// Logitech G735 on its LIGHTSPEED dongle (046d:0ad8, issue #290), and the ASTRO A30 (9886:0062,
// issue #279), whose dongle sends exactly the same frames (both scans show F2 reports starting
// f2 00 00 0c 1e 82 40 on 0xFF03/0x0001), so it is asked the same way; not yet confirmed on an A30.
//
// The dongle has no classic HID++ collection. The headset is reached through report F2 on
// 0xFF03/0x0001 (271 bytes each way), which wraps HID++ 2.0 messages after a 16-byte header:
//
//   request  F2 01 05 1E FA 82 40 CE 00 00 00 20 00 00 00 00 | index  fn<<4|sw  params...
//   reply    F2 00 .. (16 bytes)                              | index  fn<<4|sw  data...
//   error    F2 00 .. (16 bytes)                              | FF  index  fn<<4|sw  code
//
// The root feature (index 0) getFeature(0x0104, the battery feature) gives the battery's index; its
// function 0 answers [level %] [next level] [state], state 1 or 2 = charging. Only these two reads are
// sent. Facts from TaskbarVitals (symNistaken, src/drivers/logitech_g735.cpp, from a USB capture of
// G HUB, checked on the headset) and Wireless-Device-Battery-Monitor (logitech_g735.rs); code our own.
const session = require('../session');

const PRODUCTS = new Map([[0x046d, new Set([0x0ad8])], [0x9886, new Set([0x0062])]]);
const REPORT = 0xf2;
const SOFTWARE_ID = 0x0b; // keeps the replies apart from G HUB's
const HEADER = [0xf2, 0x01, 0x05, 0x1e, 0xfa, 0x82, 0x40, 0xce, 0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00, 0x00];
const BATTERY_FEATURE = [0x01, 0x04];
const REPLY_MS = 1000;
const READ_SLICE_MS = 100;

const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff03 && c.usage === 0x01) || null;

function matches(logicalDevice) {
  const products = PRODUCTS.get(logicalDevice.vendorId);
  return !!products && products.has(logicalDevice.productId) && !!channelOf(logicalDevice);
}

// Shorter than the report: hidapi pads it to the collection's own length.
const request = (index, fn, params = []) => [...HEADER, index, (fn << 4) | SOFTWARE_ID, ...params];

// { data } for the answer to (index, fn), { error: true } for its error, null for anything else.
function replyTo(r, index, fn) {
  if (r.length < HEADER.length + 4 || r[0] !== REPORT || r[1] !== 0x00) return null;
  const m = r.slice(HEADER.length);
  const fnsw = (fn << 4) | SOFTWARE_ID;
  if (m[0] === index && m[1] === fnsw) return { data: m.slice(2) };
  if (m[0] === 0xff && m[1] === index && m[2] === fnsw) return { error: true };
  return null;
}

function parseBattery(data) {
  if (!data || !data.length || data[0] < 1 || data[0] > 100) return null;
  return { capacity: data[0], charging: data[2] === 1 || data[2] === 2 };
}

async function call(channel, dev, index, fn, params) {
  await session.readQueued(channel.path, dev);
  await session.write(channel.path, dev, request(index, fn, params));
  const deadline = Date.now() + REPLY_MS;
  while (Date.now() < deadline) {
    const reply = replyTo(await session.read(channel.path, dev, READ_SLICE_MS), index, fn);
    if (reply) return reply;
  }
  return null;
}

async function readBattery(logicalDevice) {
  const channel = channelOf(logicalDevice);
  if (!channel) throw new Error('no command channel');
  const dev = await session.acquire(channel.path);
  const feature = await call(channel, dev, 0x00, 0, BATTERY_FEATURE);
  if (!feature) throw new Error('headset is not answering');
  if (feature.error || !feature.data[0]) throw new Error('headset has no battery feature');
  const battery = await call(channel, dev, feature.data[0], 0, []);
  if (!battery || battery.error) throw new Error('headset is off');
  const reading = parseBattery(battery.data);
  if (!reading) throw new Error('headset is off');
  return reading;
}

module.exports = { id: 'logitech-f2', matches, readBattery, request, replyTo, parseBattery };
