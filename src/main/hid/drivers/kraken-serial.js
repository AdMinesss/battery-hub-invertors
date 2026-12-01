// Razer Kraken V3 Pro on its HyperSpeed dongle 1532:052C (issue #315). The dongle's HID side is only the
// media keys: Razer Synapse reads the headset through the dongle's USB serial port (interface 4, CDC,
// 9600 8N1 with DTR raised), with Bluetooth-HCI-style frames:
//
//   request  01 F3 FF 18 02 20 24 00 ... 00            28 bytes: vendor command FFF3, read (20), 0x24
//   reply    04 0E 1C 01 F3 FF 00 02 20 24 v0 v1 v2 v3 ...   31 bytes
//            v0 bit 0x04 = charging (01 on battery, 05 on the charger), v3 = level % in 10 % steps
//
// From razer-peripherals-protocol (immortalbob, razer-kraken-v3-pro.md, USB captures of Synapse and
// reads on a real headset) and OmaKraken (Dankestrick, MIT); an owner confirmed level and charging read
// this way in Wireless-Device-Battery-Monitor (its #234). A headset that is off sends no reply. Only
// this read is sent (the headset's command set also has writes). The port has one owner at a time, and
// Synapse loses the headset if another program takes it, so nothing is opened while Synapse runs.
const { execFile } = require('child_process');
const path = require('path');

const VENDOR = 0x1532;
const PRODUCT = 0x052c;
const SCRIPT = path.join(__dirname, '..', 'serial-exchange.ps1');
const REQUEST = [0x01, 0xf3, 0xff, 0x18, 0x02, 0x20, 0x24];
const REPLY = [0x04, 0x0e, 0x1c, 0x01, 0xf3, 0xff, 0x00, 0x02];
const REPLY_LENGTH = 31;

function matches(logicalDevice) {
  return logicalDevice.vendorId === VENDOR && logicalDevice.productId === PRODUCT;
}

const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

// The reading in the bytes the port returned: the 0x24 status reply, wherever it starts (Windows can hand
// over its leading 04 on its own), whether the dongle sent it as the answer or by itself.
function parseStatus(bytes) {
  for (let at = 0; at + REPLY_LENGTH <= bytes.length; at++) {
    if (!REPLY.every((b, i) => bytes[at + i] === b) || bytes[at + 9] !== 0x24) continue;
    const flags = bytes[at + 10];
    const level = bytes[at + 13];
    if (level > 100) continue;
    return { capacity: level, charging: (flags & 0x04) !== 0 };
  }
  return null;
}

function synapseRunning() {
  return new Promise((resolve) => {
    execFile('tasklist.exe', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      resolve(!err && /^"razer synapse/im.test(String(stdout)));
    });
  });
}

function exchange() {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT,
    '-Vid', '1532', '-ProductId', '052C', '-Requests', hex(REQUEST), '-FrameLength', '28',
    '-ReplyPrefix', hex([...REPLY, 0x20, 0x24]), '-ReplyLength', String(REPLY_LENGTH), '-Dtr', '-TimeoutMs', '700'];
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', args, { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      if (err && err.code === 4) return reject(new Error('no serial port for the headset'));
      if (err && err.code === 5) return reject(new Error('serial port is busy (is Razer Synapse open?)'));
      if (err) return reject(new Error('headset is not answering'));
      resolve(Array.from(Buffer.from(String(stdout).trim().split(/\r?\n/)[0] || '', 'hex')));
    });
  });
}

async function readBattery() {
  if (await synapseRunning()) throw new Error('Razer Synapse is using the headset');
  const reading = parseStatus(await exchange());
  if (!reading) throw new Error('headset is off');
  return reading;
}

module.exports = { id: 'kraken-serial', matches, readBattery, parseStatus };
