// Keyboards on BY Tech's "8K Wireless Receiver" 372e:106c (issue #273), as AULA's own web driver (AULA HUB,
// hub.aulacn.com, Wireless8K transport for product 4204) and VGN HUB's BY Tech SDK (vendor-bytech, the same
// code: getBatteryStatus = command 0x87, notice FE 05 = battery change) read them. Read 2026-12-10.
// On 0xFF60/0x0061 everything goes in 20-byte reports 9, each a small packet:
//   09 66 <total | sync bit 2 << 5> <index | sync bit 1 << 6> <length | sync bit 0 << 7> <payload ≤14> <sum>
// where the sum is the low byte of every byte from 0x66 to the payload's end, and sync is a 3-bit counter.
// Every packet with a payload must be acknowledged with the same header and length 0, or the receiver
// sends it again (the owner's scan caught the same frame 10 times). The 64-byte command 09 87 00 00 01 ..
// <255 minus the sum> is sent as 5 packets; the keyboard answers 87 00 00 01 00 <length> <level> <flags>
// and sends FE 05 <level> <flags> by itself when the level changes. flags: high nibble = charging, low
// nibble = full. #273's scan: 09 66 85 01 0e fe 05 27 00 .. 24 = 39 %, as its owner saw. OpenAULA
// (protocol.md, measured on an AULA HERO 68 XS on this receiver) captured the same first request packet.
// Not confirmed on hardware.
const session = require('../session');

const VENDOR = 0x372e;
const PRODUCTS = new Set([0x106c]);
const REPORT = 0x09;
const SIZE = 20;
const ACK_WAIT_MS = 150;
const REPLY_WAIT_MS = 1500;

const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff60 && c.usage === 0x61);
const low = (bytes) => bytes.reduce((a, b) => a + b, 0) & 0xff;
const padded = (bytes) => bytes.concat(new Array(Math.max(0, SIZE - bytes.length)).fill(0));

function matches(d) {
  return d.vendorId === VENDOR && PRODUCTS.has(d.productId) && !!channelOf(d);
}

function packet(total, index, payload, sync) {
  const body = [0x66, total | ((sync & 4) << 5), index | ((sync & 2) << 6), payload.length | ((sync & 1) << 7), ...payload];
  return padded([REPORT, ...body, low(body)]);
}

// The 64-byte battery command as the 5 packets the SDK sends, sync counting on from `sync`.
function batteryRequest(sync = 1) {
  const command = new Array(63).fill(0);
  command[0] = 0x87;
  command[3] = 0x01;
  command[62] = 0xff - ((REPORT + low(command.slice(0, 62))) % 256);
  const data = [REPORT, ...command];
  const packets = [];
  for (let i = 0; i < 5; i++) packets.push(packet(5, i + 1, data.slice(i * 14, i * 14 + 14), (sync + i) & 7));
  return packets;
}

const payloadLength = (f) => f[4] & 0x7f;

function valid(f) {
  if (f.length < 6 || f[0] !== REPORT || f[1] !== 0x66) return false;
  const length = payloadLength(f);
  return length <= 14 && f.length > 5 + length && f[5 + length] === low(f.slice(1, 5 + length));
}

const ackFor = (f) => padded([REPORT, f[1], f[2], f[3], f[4] & 0x80, (f[1] + f[2] + f[3] + (f[4] & 0x80)) & 0xff]);

function level(value, flags) {
  if (value < 1 || value > 100) return null;
  if (flags & 0x0f) return { capacity: 100, charging: false };
  return { capacity: value, charging: (flags & 0xf0) !== 0 };
}

// A reading from one packet, or null. Only first packets carry the level.
function parseFrame(f) {
  if (!valid(f) || payloadLength(f) < 4 || (f[3] & 0x7f) !== 1) return null;
  if (f[5] === 0xfe && f[6] === 0x05) return level(f[7], f[8]);
  const p = f[5] === REPORT && f[6] === 0x87 ? 6 : 5;
  if (f[p] !== 0x87 || f[p + 1] !== 0x00 || payloadLength(f) < p + 8 - 5) return null;
  return level(f[p + 6], f[p + 7]);
}

let sync = 1;

async function readBattery(d) {
  const channel = channelOf(d);
  if (!channel) throw new Error('no command channel');
  const dev = await session.acquire(channel.path);
  let reading = null;
  const take = async (f) => {
    if (!valid(f)) return false;
    if (payloadLength(f) > 0) await session.write(channel.path, dev, ackFor(f));
    const r = parseFrame(f);
    if (r) reading = r;
    return payloadLength(f) === 0;
  };
  for (const f of await session.readQueued(channel.path, dev)) await take(f);
  if (reading) return reading;
  for (let attempt = 0; attempt < 2 && !reading; attempt++) {
    const packets = batteryRequest(sync);
    sync = (sync + packets.length) & 7;
    for (const p of packets) {
      for (let tries = 0; tries < 3; tries++) {
        await session.write(channel.path, dev, p);
        const end = Date.now() + ACK_WAIT_MS;
        let acked = false;
        while (!acked && Date.now() < end) {
          const f = await session.read(channel.path, dev, Math.max(1, end - Date.now()));
          if (f.length) acked = await take(f);
        }
        if (acked) break;
      }
    }
    const end = Date.now() + REPLY_WAIT_MS;
    while (!reading && Date.now() < end) {
      const f = await session.read(channel.path, dev, Math.max(1, end - Date.now()));
      if (f.length) await take(f);
    }
    // Acknowledge the rest of the answer, so the receiver doesn't keep sending it.
    const rest = Date.now() + 300;
    while (reading && Date.now() < rest) {
      const f = await session.read(channel.path, dev, Math.max(1, rest - Date.now()));
      if (!f.length) break;
      await take(f);
    }
  }
  if (!reading) throw new Error('keyboard is not answering');
  return reading;
}

module.exports = { id: 'bytech-8k', matches, readBattery, parseFrame, batteryRequest, ackFor, valid };
