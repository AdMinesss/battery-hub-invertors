// Razer wireless mice and keyboards. Every Razer device speaks the same 90-byte feature report,
// documented by OpenRazer (driver/razerchromacommon.c, driver/razercommon.h):
//
//   0 status, 1 transaction id, 2-3 remaining packets, 4 protocol, 5 data size,
//   6 command class, 7 command id, 8-87 arguments, 88 xor of bytes 2-87, 89 reserved
const session = require('../session');
const DEVICES = require('./razer-devices');

const RAZER = 0x1532;
const REPORT_SIZE = 90;
const REPORT_ID = 0x00;
const CLASS_MISC = 0x07;
const CMD_BATTERY = 0x80;
const CMD_CHARGING = 0x84;
const STATUS_NEW = 0x00; // OpenRazer's RAZER_CMD_NEW: the request is there but not handled yet
const STATUS_BUSY = 0x01;
const STATUS_OK = 0x02;
const STATUS_TIMEOUT = 0x04; // OpenRazer's RAZER_CMD_TIMEOUT: the receiver got no answer from the device
const NO_DEVICE = /is (off|not answering)$/;
const ANSWER_ATTEMPTS = 8;
const ANSWER_WAIT_MS = 40;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const entry = (productId) => DEVICES.find(([pid]) => pid === productId) || null;

function matches(logicalDevice) {
  return logicalDevice.vendorId === RAZER && !!entry(logicalDevice.productId);
}

function buildRequest(transactionId, commandId) {
  const report = new Array(REPORT_SIZE).fill(0);
  report[1] = transactionId;
  report[5] = 0x02;
  report[6] = CLASS_MISC;
  report[7] = commandId;
  for (let i = 2; i < 88; i++) report[88] ^= report[i];
  return report;
}

// Arguments of a finished reply to this command, or null if it isn't ready or isn't ours.
function parseReply(report, commandId) {
  if (report.length < REPORT_SIZE) return null;
  if (report[0] !== STATUS_OK || report[6] !== CLASS_MISC || report[7] !== commandId) return null;
  return report.slice(8, 88);
}

// How Razer's own software handles a reply (Synapse Web's 90-byte HID layer, synapse.razer.com, read
// 2026-12-10, #411 #336): a reply to another command (Synapse or Chroma talking to the device at the same
// time) or a "failure" makes it send the request again; "new" and "busy" are read again; "not supported"
// and the statuses after it are final. Before this, the first such reply ended the read.
const MAX_SENDS = 5;
const READS_PER_SEND = 10;
const NEW_READS_BEFORE_RESEND = 3;
const STATUS_FAILURE = 0x03;
const STATUS_NOT_SUPPORTED = 0x05;
const FINAL_STATUS = {
  0x06: 'profile not supported', 0x07: 'target id not supported', 0x08: 'another app (Razer Synapse) has control',
  0x09: 'not supported in this device mode', 0x0a: 'broadcast', 0x0b: 'unknown command',
};
const hex2 = (n) => n.toString(16).padStart(2, '0');

async function ask(path, dev, transactionId, commandId) {
  let foreign = 0;
  let ours = false;
  let refused = false;
  let timeouts = 0;
  for (let send = 0; send < MAX_SENDS; send++) {
    await session.sendFeatureReport(path, dev, [REPORT_ID, ...buildRequest(transactionId, commandId)]);
    let fresh = 0;
    for (let i = 0; i < READS_PER_SEND; i++) {
      await sleep(ANSWER_WAIT_MS);
      const raw = await session.getFeatureReport(path, dev, REPORT_ID, REPORT_SIZE + 1);
      const report = raw.slice(1); // hidapi puts the report id first
      const status = report[0];
      if (status === STATUS_BUSY) continue;
      if (status === STATUS_NEW) {
        if (++fresh >= NEW_READS_BEFORE_RESEND) break;
        continue;
      }
      if (report.length < REPORT_SIZE || report[6] !== CLASS_MISC || report[7] !== commandId) {
        foreign++;
        break; // another program's answer: ask again
      }
      ours = true;
      const args = parseReply(report, commandId);
      if (args) return args;
      if (status === STATUS_TIMEOUT) {
        if (++timeouts >= 2) throw new Error('device is not answering');
        break;
      }
      if (status === STATUS_FAILURE) { refused = true; break; }
      if (status === STATUS_NOT_SUPPORTED) throw new Error('device does not support the battery request (status 05)');
      throw new Error(`device did not accept the request (status ${hex2(status)}${FINAL_STATUS[status] ? `, ${FINAL_STATUS[status]}` : ''})`);
    }
  }
  if (refused) throw new Error('device refused the request (status 03)');
  if (foreign && !ours) throw new Error('another app is using the device (Razer Synapse or Chroma)');
  throw new Error('timeout waiting for battery response');
}

const working = new Map(); // logical id -> channel path that answered

async function readFrom(channel, transactionId) {
  const dev = await session.acquire(channel.path);
  const level = await ask(channel.path, dev, transactionId, CMD_BATTERY);
  // A sleeping mouse answers through its receiver with an empty level.
  if (level[1] === 0) throw new Error('device is off');
  const charging = await ask(channel.path, dev, transactionId, CMD_CHARGING).then((a) => !!a[1], () => null);
  return { capacity: Math.round((level[1] * 100) / 255), charging };
}

// How much an error says about the device: a channel that took the request and answered (or that
// says the device is away) says more than one that couldn't take a feature report at all. Several
// collections can't, so the last error alone hid what the mouse's own channel answered (#340 #359 #361).
const weight = (e) => (NO_DEVICE.test(e.message) ? 3 : /^(device (did not accept|refused|does not support)|another app|timeout waiting)/.test(e.message) ? 2 : 1);
const isMouse = (c) => c.usagePage === 0x01 && c.usage === 0x02;

// The feature report lives on one collection, and which one differs by model: by interface, the
// mouse collection first within one.
async function readBattery(logicalDevice) {
  const found = entry(logicalDevice.productId);
  if (!found) throw new Error('unsupported device');
  const known = logicalDevice.channels.find((c) => c.path === working.get(logicalDevice.id));
  const channels = known ? [known] : [...logicalDevice.channels]
    .sort((a, b) => (a.interface - b.interface) || (isMouse(b) - isMouse(a)));
  let error = null;
  for (const channel of channels) {
    try {
      const reading = await readFrom(channel, found[1]);
      working.set(logicalDevice.id, channel.path);
      return reading;
    } catch (e) {
      if (!error || weight(e) > weight(error)) error = e;
      if (NO_DEVICE.test(e.message)) break; // the receiver answered: no other channel will do better
    }
  }
  working.delete(logicalDevice.id);
  throw error || new Error('no command channel');
}

module.exports = { id: 'razer', matches, readBattery, buildRequest, parseReply, ask };
