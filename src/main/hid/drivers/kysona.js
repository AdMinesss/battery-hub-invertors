// Battery protocol for VXE / Kysona-family wireless mice (shared OEM firmware).
// Reverse-engineered from Linux's in-tree driver: drivers/hid/hid-kysona.c
// Request: report 0x08, subcommand 0x04 (BATTERY_REPORT_ID), fixed trailing checksum 0x49.
// Response arrives async on the same 0xFF02 collection:
//   byte[6]  = capacity percent (0-100)
//   byte[7]  = charging flag (0/1)
//   byte[8-9] = voltage in mV, big-endian
//
// Linux now runs this family in drivers/hid/hid-pulsar.c, which also asks the receiver whether it
// has the mouse at all (CMD_STATUS): subcommand 0x03, checksum 0x4a. byte[6] of the answer is 1
// while the mouse is connected and 0 when it isn't. Checked on a VXE R1 Pro: 0 within a second of
// switching it off, 1 again on switching it on, and also 0 once it naps, about 10 s after the last
// move. VXE's own app (V HUB, hub.atk.pro) asks the receiver the same before reading the battery and,
// when the mouse isn't there, shows it as sleeping and keeps its last battery level (its tray gets
// the last level with a sleep flag). So that answer is "mouse is asleep", not "off": the card keeps
// the last level.
const { findChannel } = require('../catalog');
const session = require('../session');
const compx = require('./compx');
const table = require('./table');

const USAGE_PAGE_COMMAND = 0xFF02;
const BATTERY_REQUEST = [0x08, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x49];
const STATUS_REQUEST = [0x08, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x4a];
const FRAME_LENGTH = 17;
const OFF_ANSWERS = 2; // "not connected" this many times in a row; one can catch the switch moving
const ASLEEP = 'mouse is asleep';
const RESPONSE_TIMEOUT_MS = 4000;
const REPOKE_MS = 500; // this firmware often ignores a single request; poke until it answers
const READ_SLICE_MS = 100;

const KNOWN_VENDOR_IDS = new Set([0x3554]); // VXE
// Other brands on the same Compx receiver chip: ATK/MADLIONS (0x373B, which Linux's hid-pulsar
// lists for the VXE R1 SE dongle 373b:1085), and receivers that call themselves Compx under
// 0x25A7 and 0x260D. They're only claimed with the chip's own layout, the command collection
// 0xFF02/0x0002 next to 0xFF04/0x0002: the same name sits on other chips (NearLink, 0xFFB1).
// 0x379A is HATOR's (Quasar 3 PRO 379a:3328, issue #261: its report 8 answer 08 04 .. 5f was the real 95 %).
const COMPX_CHIP_VENDOR_IDS = new Set([0x373b, 0x25a7, 0x260d, 0x379a]);
const hasCollection = (logicalDevice, usagePage, usage) => logicalDevice.channels.some((c) => c.usagePage === usagePage && c.usage === usage);
const hasCompxLayout = (logicalDevice) => hasCollection(logicalDevice, 0xff02, 0x0002) && hasCollection(logicalDevice, 0xff04, 0x0002);

// VGN (0x391D) puts several protocols under one vendor id. These mice and receivers are the ones
// its web driver (drive.vgnlab.com.cn, type "vgn-y2") reads with this protocol, byte for byte:
// Dragonfly 3 MasterGT 391d:101d with receiver 391d:1a1a (issue #235), and its siblings.
const VGN = 0x391d;
const VGN_COMPX_PIDS = new Set([0x1005, 0x1a05, 0x101d, 0x1a1a, 0x1032, 0x102d, 0x1034, 0x1a2f, 0x1035, 0x1a30, 0x1036, 0x1a31, 0x1038, 0x1a32, 0x1039, 0x1a33]);

// Other brands on the same frame, by exact id (each of these vendor ids also has products that speak
// something else), on 0xFF02/0x0002:
//   Pulsar 8K Dongle Gen.2 and CrazyLight cables (HaloBattery #164 and its Gen.2 notes; pulsar-mouse-linux,
//     tested on the mice): 3710:5406, 3414, 3510, 3527, 5504, 7507
//   G-Wolves shared 8K receiver 33e4:3854 (HaloBattery #297: 80 %, 4013 mV)
//   Endgame Gear XM2we 3367:1961 and iRocks M31R 14a5:c009 / c010: the Redragon split, feature 8 in and
//     report 9 on 0xFF01 out (okms/xm2we-linux PROTOCOL.md; HaloBattery: 90 % = the official tool, #309)
//   HECATE G3M PRO (upgraded) receiver 35bb:d3fb (issue #391): HECATE's own HIDUsb.dll asks 08 04 on
//     0xFF02/0x0002 (956zs/hecatectl, 90 % on hardware; evren-oct/vigil-watt, 50 % from HECATE Connect's
//     config). By exact id: HECATE's G5 Max headsets under 0x35bb have that collection too.
const OTHER_BRANDS = new Set(['3710:5406', '3710:3414', '3710:3510', '3710:3527', '3710:5504', '3710:7507', '33e4:3854', '3367:1961', '14a5:c009', '14a5:c010', '35bb:d3fb']);
const idOf = (d) => `${(d.vendorId || 0).toString(16).padStart(4, '0')}:${(d.productId || 0).toString(16).padStart(4, '0')}`;

function matches(logicalDevice) {
  if (compx.matches(logicalDevice)) return false;
  // A device the table describes with its own frame (Lofree's keyboard flag, Zebronics) is left to it.
  if (table.find(logicalDevice)) return false;
  if (logicalDevice.vendorId === VGN) return VGN_COMPX_PIDS.has(logicalDevice.productId) && hasCollection(logicalDevice, 0xff02, 0x0002);
  if (OTHER_BRANDS.has(idOf(logicalDevice))) return hasCollection(logicalDevice, 0xff02, 0x0002);
  if (KNOWN_VENDOR_IDS.has(logicalDevice.vendorId)) return !!findChannel(logicalDevice, USAGE_PAGE_COMMAND);
  if (COMPX_CHIP_VENDOR_IDS.has(logicalDevice.vendorId) && hasCompxLayout(logicalDevice)) return true;
  // Redragon-style receivers with only the command collection and the answer-only 0xFF01 (25a7:fa70,
  // issue #151). Its scan shows no feature report 8, so readSplit sends the request as a plain write.
  return logicalDevice.vendorId === 0x25a7 && hasCollection(logicalDevice, 0xff02, 0x0002) && !!answerChannel(logicalDevice);
}

// Turn one raw frame into a reading, or null if it isn't a usable battery frame.
// Report 0x09 is the same answer from receivers that send it on another collection (see readSplit).
// Redragon's own software reads its level as 0-10 when byte 5 (the data length) is 1 or byte 4 is
// 0x0A, and bit 7 of the level as charging (OpenMouse-Project/mouse-protocol, Redragon M719 Pro).
// Some receivers send 0-10 without either sign: tenths is set for those (TENTHS_RECEIVERS).
// At 100 the mouse is full: it keeps saying "charging" while on its cable, so that is read as done.
function parseFrame(arr, tenths = false) {
  if (arr[1] !== 0x04) return null;
  if (arr[0] === 0x08) {
    let capacity = arr[6];
    // firmware sends a zeroed "not ready yet" frame sometimes; keep waiting for a real one
    if (!(capacity > 0 && capacity <= 100)) return null;
    if (tenths && capacity <= 10) capacity *= 10;
    // charging only when byte 7 is 1, as ATK/VXE's own hub reads it (COMPX GetBatteryLevel, Jr.charging)
    return { capacity, charging: capacity < 100 && arr[7] === 1, voltageMv: (arr[8] << 8) | arr[9] };
  }
  if (arr[0] !== 0x09 || arr.length < 8) return null;
  let capacity = arr[6] & 0x7f;
  if ((tenths || arr[5] === 0x01 || arr[4] === 0x0a) && capacity <= 10) capacity *= 10;
  if (!(capacity > 0 && capacity <= 100)) return null;
  return { capacity, charging: capacity < 100 && (!!arr[7] || !!(arr[6] & 0x80)) };
}

// The receiver's answer to the status request: true while it has the mouse, false when it
// doesn't, null for any other frame. The checksum is checked as Linux does.
function parseStatus(arr) {
  if (arr.length < FRAME_LENGTH || (arr[0] !== 0x08 && arr[0] !== 0x09) || arr[1] !== 0x03 || arr[6] > 1) return null;
  let sum = 0;
  for (let i = 0; i < FRAME_LENGTH - 1; i++) sum += arr[i];
  if (((0x55 - sum) & 0xff) !== arr[FRAME_LENGTH - 1]) return null;
  return arr[6] === 1;
}

// The command collection first, then the other vendor collections, in case a receiver in this
// family refuses the request on 0xFF02. (The Compx keyboard receiver that first showed this turned out
// to speak another protocol, which has its own driver now.)
function commandChannels(logicalDevice) {
  const main = findChannel(logicalDevice, USAGE_PAGE_COMMAND);
  const others = logicalDevice.channels.filter((c) => c !== main && c.usagePage >= 0xff00);
  return main ? [main, ...others] : [];
}

async function readBattery(logicalDevice) {
  // Cards added before the Compx keyboard receiver had its own driver are saved under this one.
  if (compx.matches(logicalDevice)) return compx.readBattery(logicalDevice);
  return readMouse(logicalDevice);
}

// The mouse read itself, also used by compx.js when the 3554:fa09 receiver turns out to carry a mouse.
async function readMouse(logicalDevice) {
  const channels = commandChannels(logicalDevice);
  if (!channels.length) throw new Error('no command channel');
  // A channel that refuses the request, or has no input report and doesn't answer through feature
  // reports either, passes to the next one. If none answers, the error names what each one said, so
  // a device report shows where it failed.
  const failures = [];
  const answers = answerChannel(logicalDevice);
  const tenths = readsTenths(logicalDevice);
  for (const channel of channels) {
    try {
      return await readFrom(channel, channel === channels[0] ? answers : null, tenths);
    } catch (e) {
      if (!/cannot write|could not read/i.test(e.message)) throw e;
      failures.push({ channel, error: e });
    }
  }
  if (failures.length === 1) throw failures[0].error;
  const name = (c) => `${c.usagePage.toString(16)}:${c.usage === undefined ? '----' : c.usage.toString(16).padStart(4, '0')}`;
  throw new Error(failures.map((f) => `${name(f.channel)} ${f.error.message}`).join('; '));
}

// Some receivers in this family, such as 25a7:fa07 (Redragon M901P-KS, issue #92) and 25a7:fa7c
// (AJAZZ AJ199, issue #196), have report 8 only as a 17-byte feature report, so the command
// collection has no input report and every read fails. Those are asked with SetFeature and
// answered with GetFeature. A path is remembered as feature-only once a read fails there and
// forgotten again if the feature way fails too.
const featureOnly = new Set();
const FEATURE_WAIT_MS = 150;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sameBytes = (a, b) => a.length >= b.length && b.every((x, i) => a[i] === x);

async function readFrom(channel, answers, tenths = false) {
  if (answers && split.has(channel.path)) return readSplit(channel, answers, tenths);
  if (featureOnly.has(channel.path)) return readByFeature(channel, tenths);
  try {
    return await readByInput(channel, tenths);
  } catch (e) {
    if (!/could not read/i.test(e.message)) throw e;
    if (answers) {
      try {
        const reading = await readSplit(channel, answers, tenths);
        split.add(channel.path);
        return reading;
      } catch (splitError) {
        if (splitError.message === ASLEEP) throw splitError;
      }
    }
    featureOnly.add(channel.path);
    try {
      return await readByFeature(channel, tenths);
    } catch (featureError) {
      if (featureError.message === ASLEEP) throw featureError;
      // Not a feature-only receiver either: report what went wrong both ways.
      throw new Error(`${e.message} (feature reports: ${featureError.message})`);
    }
  }
}

// The answer can take a moment, so it is read a few times before the request is sent again.
const FEATURE_READS = 4;
async function askByFeature(channel, dev, request) {
  await session.sendFeatureReport(channel.path, dev, request);
  for (let i = 0; i < FEATURE_READS; i++) {
    await sleep(FEATURE_WAIT_MS);
    const answer = await session.getFeatureReport(channel.path, dev, request[0], FRAME_LENGTH);
    if (!sameBytes(answer, request)) return answer; // our own request read back is no answer
  }
  return [];
}

async function readByFeature(channel, tenths = false) {
  try {
    const dev = await session.acquire(channel.path);
    const deadline = Date.now() + RESPONSE_TIMEOUT_MS;
    let offInARow = 0;
    while (Date.now() < deadline) {
      const status = parseStatus(await askByFeature(channel, dev, STATUS_REQUEST));
      if (status === false) {
        if (++offInARow >= OFF_ANSWERS) throw new Error(ASLEEP);
      } else {
        offInARow = 0;
        const reading = parseFrame(await askByFeature(channel, dev, BATTERY_REQUEST), tenths);
        if (reading) return reading;
      }
      await sleep(REPOKE_MS);
    }
    throw new Error('timeout waiting for battery response');
  } catch (e) {
    if (e.message !== ASLEEP) featureOnly.delete(channel.path);
    throw e;
  }
}

// Redragon receivers (25a7:fa07 is the M913's, issue #92; VSG Aquila Fly 25a7:fa3f, issue #224)
// take the request as feature report 8 on the command collection, but answer it as input report 9
// on 0xFF01, a collection with only an input report (shown as "ff01:----"). So that one is opened
// and emptied first, since Windows only keeps reports for an open handle, and the answer is read
// there. Sources: OpenMouse-Project/mouse-protocol (Redragon M719 Pro 25a7:fa7e, checked on the
// mouse; Pulsar on 25a7:fa7b/fa7c) and packerlschupfer/pulsar-mouse-linux.
const split = new Set();
// Receivers whose report 9 level is 0-10 without saying so: VSG Aquila Fly 25a7:fa3f (issue #224,
// checked against VSG's own software from 10 to 100%) and 25a7:fa07, the Redragon M913's receiver,
// which dokutan/mouse_m908 reads as 0-10.
// fa07 and fa08 are the Redragon M901P-KS's receiver and cable: Redragon's own software for it (OemDrv,
// read 2026-12-01) takes only levels 0-10 there and shows them x10.
// 0xfa4a: Ardor Gaming Renegade (issue #406); its owner on BatteryTray (qu1ncky/BatteryTray #18) captured
// 09 04 00 00 00 02 07 .. 3F while Ardor's own utility showed 70 %, the frame in #406's scan.
const TENTHS_RECEIVERS = new Set([0xfa3f, 0xfa07, 0xfa08, 0xfa4a]);
// On its cable the mouse shows up under its own wired id, which the poller reads for the receiver's
// card and marks with savedAs (the card's id, "vendor:product:serial"). That read keeps the
// receiver's scale: on 2.0.9 the VSG fell back to 0-10 on the cable (issue #224).
const tenthsId = (id) => { const [v, p] = String(id || '').split(':').map(Number); return v === 0x25a7 && TENTHS_RECEIVERS.has(p); };
const readsTenths = (d) => TENTHS_RECEIVERS.has(d.productId) || tenthsId(d.savedAs);
const answerChannel = (logicalDevice) => logicalDevice.channels.find((c) => c.usagePage === 0xff01) || null;

async function readSplit(channel, answers, tenths = false) {
  const out = await session.acquire(channel.path);
  const dev = await session.acquire(answers.path);
  await session.readQueued(answers.path, dev);
  // Feature report 8 where the receiver has one; a plain write where it doesn't (25a7:fa70).
  let byWrite = false;
  const send = async (request) => {
    if (!byWrite) {
      try { return await session.sendFeatureReport(channel.path, out, request); } catch (e) { byWrite = true; }
    }
    return session.write(channel.path, out, request);
  };
  const deadline = Date.now() + RESPONSE_TIMEOUT_MS;
  let nextPoke = 0;
  let offInARow = 0;
  let connected = null;
  while (Date.now() < deadline) {
    if (Date.now() >= nextPoke) {
      await send(STATUS_REQUEST);
      if (connected !== false) await send(BATTERY_REQUEST);
      nextPoke = Date.now() + REPOKE_MS;
    }
    const frame = await session.read(answers.path, dev, READ_SLICE_MS);
    const reading = parseFrame(frame, tenths);
    if (reading) return reading;
    const status = parseStatus(frame);
    if (status === true) { connected = true; offInARow = 0; }
    else if (status === false) {
      connected = false;
      if (++offInARow >= OFF_ANSWERS) throw new Error(ASLEEP);
    }
  }
  throw new Error('timeout waiting for battery response');
}

async function readByInput(channel, tenths = false) {
  const dev = await session.acquire(channel.path);
  await session.readQueued(channel.path, dev); // a late reply to an old request is stale

  // Ask whether the receiver has the mouse, and for the battery only while it says yes. A battery
  // request makes the receiver try to reach the mouse, and while it tries, its status answer can say
  // "connected" for a mouse that is asleep or off (seen on a VXE R1 Pro), so the status question goes
  // on until the battery answers. A receiver that never answers it gets the battery request anyway.
  const deadline = Date.now() + RESPONSE_TIMEOUT_MS;
  let nextPoke = 0;
  let pokes = 0;
  let connected = null; // the latest status answer
  let offInARow = 0;
  while (Date.now() < deadline) {
    if (Date.now() >= nextPoke) {
      await dev.write(STATUS_REQUEST);
      if (connected || (connected === null && pokes > 0)) await dev.write(BATTERY_REQUEST);
      pokes += 1;
      nextPoke = Date.now() + REPOKE_MS;
    }
    const frame = await session.read(channel.path, dev, READ_SLICE_MS);
    const reading = parseFrame(frame, tenths);
    if (reading) return reading;
    const status = parseStatus(frame);
    if (status === true) {
      if (!connected) nextPoke = 0; // ask for the battery straight away
      connected = true;
      offInARow = 0;
    } else if (status === false) {
      connected = false;
      if (++offInARow >= OFF_ANSWERS) throw new Error(ASLEEP);
    }
  }
  throw new Error('timeout waiting for battery response');
}

// The mouse reappears under another product id while charging over its cable.
module.exports = { id: 'kysona', hasWiredIdentity: true, matches, parseFrame, parseStatus, readBattery, readMouse, readsTenths };
