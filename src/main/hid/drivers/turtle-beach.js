// Turtle Beach Burst II Air on its receiver (10f5:5004, issue #366) and its cable (10f5:5002), as
// burstcontrol (artyomkulimov, MIT) reads it; that project worked the protocol out of Swarm II's own
// BURST_II_AIR.dll and read the battery on a real mouse (51 % on the cable).
// Feature report 3, 64 bytes, on the 0xFF00/0x0001 collection:
//   request  03 <sum of bytes 2-63> <command> <payload length> 00 <target: 1 receiver, 0 cable> <payload>
//   reply    03 <command> 00 <body length> 00 <body>
// On the receiver every transaction is wrapped in 80 (take) ... 81 (give back), and 81 is always sent.
// The battery is settings block 0, ten bytes: 82 with the header 40 00 <kind 0> 00 00 00 00 <10> 00 00,
// then 82 with 81 (chunk 1); the chunk's body is 81 <block>, the level at block byte 5, charging at 7.
const session = require('../session');

const VENDOR = 0x10f5;
const RECEIVER = 0x5004;
const CABLE = 0x5002;
const LENGTH = 64;
const BUSY = [0xc0, 0x02];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff00 && c.usage === 0x01);

function matches(d) {
  return d.vendorId === VENDOR && (d.productId === RECEIVER || d.productId === CABLE) && !!channelOf(d);
}

function packet(command, payload, target) {
  const bytes = new Array(LENGTH).fill(0);
  bytes[0] = 3; bytes[2] = command; bytes[3] = payload.length; bytes[5] = target;
  payload.forEach((b, i) => { bytes[6 + i] = b; });
  bytes[1] = bytes.slice(2).reduce((a, b) => (a + b) & 0xff, 0);
  return bytes;
}

// The reply's body, or an error.
function bodyOf(reply, command) {
  if (reply.length < 5 || reply[0] !== 3 || reply[1] !== command || reply[2] !== 0 || reply.length < 5 + reply[3]) {
    throw new Error('mouse is not answering');
  }
  const body = reply.slice(5, 5 + reply[3]);
  if (body.length === 2 && body[0] === BUSY[0] && body[1] === BUSY[1]) throw new Error('mouse is not answering');
  return body;
}

// The level and charging from block 0's first chunk (81 <ten bytes>).
function parseBattery(chunk) {
  if (chunk.length < 11 || chunk[0] !== 0x81) return null;
  const level = chunk[6];
  if (level > 100) return null;
  return { capacity: level, charging: chunk[8] !== 0 };
}

async function readBattery(d) {
  const channel = channelOf(d);
  if (!channel) throw new Error('no command channel');
  const dev = await session.acquire(channel.path);
  const target = d.productId === CABLE ? 0 : 1;
  const exchange = async (command, payload = []) => {
    await session.sendFeatureReport(channel.path, dev, packet(command, payload, target));
    await sleep(50); // the receiver needs the time to reach the mouse
    return bodyOf(await session.getFeatureReport(channel.path, dev, 3, LENGTH), command);
  };
  const work = async () => {
    const header = [0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 10, 0x00, 0x00];
    const answer = await exchange(0x82, header);
    if (answer.length < 9 || answer.slice(0, 9).some((b, i) => b !== header[i])) throw new Error('mouse is not answering');
    const reading = parseBattery(await exchange(0x82, [0x81].concat(new Array(57).fill(0))));
    if (!reading) throw new Error('mouse is not answering');
    return reading;
  };
  if (target === 0) return work();
  await exchange(0x80);
  try {
    return await work();
  } finally {
    await exchange(0x81).catch(() => {});
  }
}

module.exports = { id: 'turtle-beach', matches, readBattery, packet, parseBattery };
