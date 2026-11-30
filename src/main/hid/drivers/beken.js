// The Xenta/Beken 2.4G receivers (1d57:fa60, fa61, fa55, fa65) and the IO Nova SE on its cable (1d57:2015),
// used by Attack Shark, Delux, Inphic, IO and other mice (issues #20, #73, #88, #175, #260, #284). The
// battery isn't asked for: the receiver broadcasts it about every 2 seconds on its own interface:
//
//   03 <model> <event 40 or 41> <state> <level>    state 01 on battery, 02 on power (fully charged on
//                                                  fa65), 03 charging; level 0-100
//   03 <model> 01 00 00                            sent while the link blinks: not a reading
//
// The model byte differs per mouse (E5 V3 Pro, 55 X11, 4E X3 Max, 24 V6, 47 IO Nova SE, 10 X6 / R1 ...)
// and isn't checked; the V6 and the Delux M900 Pro send event 41. The X6 / R1 (model 10) counts its
// level in tens (03 10 40 01 09 is 90 %), and the ARDOR GAMING Fury V2 (model 00) sends a quarter tier
// in the state byte instead (13, 33, 73, F3 or with 7 low: 25, 50, 75, 100 %). Right after the link
// comes up a mouse may send one wrong 03 .. 40 01 64, so a lone 100 % frame is not taken.
// From Attack Shark Battery KDE (gitlab.com/gabriel17166/Attack-Shark-Battery-KDE, sharktray/mouse.py)
// and the model table and frames gathered by TaskbarVitals and Wireless-Device-Battery-Monitor
// (attackshark.rs, from captures on several of these mice).
//
// When the vendor's own app holds the collection without sharing write access, hidapi gets a handle
// that can't read ("could not read data from device", issue #284); the frames are then read through a
// small script that opens the collection read-only.
const { execFile } = require('child_process');
const path = require('path');
const session = require('../session');

const VENDOR = 0x1d57;
const RECEIVER = 0xfa60;
const RECEIVER_R1 = 0xfa61; // the X6 / R1's own receiver (issue #304)
const RECEIVER_8K = 0xfa65;
const PRODUCTS = new Set([RECEIVER, RECEIVER_R1, 0xfa55, RECEIVER_8K, 0x2015]);
const LISTEN_MS = 4500; // a frame every ~2 s; two equal ones confirm a reading
const READ_SLICE_MS = 100;
const TENS_MODEL = 0x10;
const FURY_MODEL = 0x00;
const FURY_TIERS = new Set([0x13, 0x33, 0x73, 0xf3, 0x17, 0x37, 0x77, 0xf7]);
const SCRIPT = path.join(__dirname, '..', 'listen-input.ps1');
// The broadcast comes on the receiver's own interface, not on its mouse, keyboard or media keys.
const isVendorChannel = (c) => c.usagePage !== 0x01 && c.usagePage !== 0x0c;

function matches(logicalDevice) {
  return logicalDevice.vendorId === VENDOR && PRODUCTS.has(logicalDevice.productId) && logicalDevice.channels.some(isVendorChannel);
}

function parseFrame(f, productId = RECEIVER) {
  if (!f || f.length < 5 || f[0] !== 0x03) return null;
  if (f[1] === FURY_MODEL && f[2] === 0x40 && FURY_TIERS.has(f[3])) {
    return { capacity: { 0x1: 25, 0x3: 50, 0x7: 75 }[f[3] >> 4] || 100, charging: false };
  }
  if ((f[2] !== 0x40 && f[2] !== 0x41) || f[4] > 100) return null;
  let level = f[4];
  if ((productId === RECEIVER || productId === RECEIVER_R1) && f[1] === TENS_MODEL && level <= 10) level *= 10;
  if (productId === RECEIVER_8K && f[3] === 0x02) return { capacity: 100, charging: false };
  if (level < 1) return null;
  return { capacity: level, charging: f[3] === 0x03 };
}

// The reading from one listen's frames: the first one confirmed by an equal frame right after it, else
// the last one, unless that is the lone 100 % a mouse may send as its link comes up.
function pick(frames) {
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].capacity === frames[i - 1].capacity && frames[i].charging === frames[i - 1].charging) return frames[i];
  }
  const last = frames[frames.length - 1];
  if (!last || (frames.length === 1 && last.capacity === 100 && !last.charging)) return null;
  return last;
}

async function listen(channel, productId) {
  const dev = await session.acquire(channel.path);
  const queued = (await session.readQueued(channel.path, dev)).map((f) => parseFrame(f, productId)).filter(Boolean);
  if (queued.length) return queued[queued.length - 1]; // frames from between polls: the mouse is up
  const frames = [];
  const deadline = Date.now() + LISTEN_MS;
  while (Date.now() < deadline) {
    const reading = parseFrame(await session.read(channel.path, dev, READ_SLICE_MS), productId);
    if (!reading) continue;
    frames.push(reading);
    const confirmed = pick(frames);
    if (confirmed && frames.length > 1) return confirmed;
  }
  return pick(frames);
}

function listenReadOnly(channel, productId) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, channel.path, String(LISTEN_MS)],
      { windowsHide: true, timeout: LISTEN_MS + 4000 }, (err, stdout) => {
        const frames = String(stdout || '').split(/\r?\n/).filter(Boolean)
          .map((l) => parseFrame(Array.from(Buffer.from(l.trim(), 'hex')), productId)).filter(Boolean);
        resolve(pick(frames));
      });
  });
}

async function readBattery(logicalDevice) {
  let lastError = null;
  // The status collection (page 0x000A) first: the others are listened to only if it says nothing.
  const channels = logicalDevice.channels.filter(isVendorChannel).sort((a, b) => (b.usagePage === 0x0a) - (a.usagePage === 0x0a));
  for (const channel of channels) {
    try {
      const reading = await listen(channel, logicalDevice.productId);
      if (reading) return reading;
    } catch (e) {
      lastError = e;
      if (/could not read|cannot open/i.test(e.message)) {
        const reading = await listenReadOnly(channel, logicalDevice.productId);
        if (reading) return reading;
      }
    }
  }
  if (lastError && !/timeout|could not read|cannot open/i.test(lastError.message)) throw lastError;
  throw new Error('mouse is not answering');
}

module.exports = { id: 'beken', matches, readBattery, parseFrame, pick };
