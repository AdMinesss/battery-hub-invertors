// MSI GM41 Lightweight Wireless (issue #155): its receiver 0db0:0d4c and the mouse on its cable 0d4b, as MSI's
// own MSI Center 2.0.76 reads it (UC_Gaming Gear.dll: Class_Mouse_GM41W.ReadInput, MainWindow.GM41WBattery;
// read 2026-12-10). MSI Center sends nothing for it: the mouse sends A0 <raw lo> <raw hi> <charging> by itself
// on its interface 1 (0xFF10/0x0006 in the owner's scan), and the level is (raw - 1693) / 3.14, kept within
// 1-100. On the cable MSI Center always shows it charging. Nothing is written to it. Not confirmed on hardware.
const session = require('../session');

const VENDOR = 0x0db0;
const RECEIVER = 0x0d4c;
const CABLE = 0x0d4b;
const TIMEOUT_MS = 4000;

const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff10 && c.usage === 0x06);

function matches(d) {
  return d.vendorId === VENDOR && (d.productId === RECEIVER || d.productId === CABLE) && !!channelOf(d);
}

function parseFrame(f, productId) {
  const o = f[0] === 0xa0 ? 0 : f[1] === 0xa0 ? 1 : -1; // with or without a report id in front
  if (o < 0 || f.length < o + 4) return null;
  const raw = f[o + 1] | (f[o + 2] << 8);
  const capacity = Math.min(100, Math.max(1, Math.trunc((raw - 1693) / 3.14)));
  return { capacity, charging: productId === CABLE || f[o + 3] > 0 };
}

async function readBattery(d) {
  const channel = channelOf(d);
  if (!channel) throw new Error('no status channel');
  const dev = await session.acquire(channel.path);
  const parse = (f) => parseFrame(f, d.productId);
  const queued = (await session.readQueued(channel.path, dev)).map(parse).filter(Boolean);
  if (queued.length) return queued[queued.length - 1];
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const reading = parse(await session.read(channel.path, dev, 100));
    if (reading) return reading;
  }
  // It sends its level while it is used; until it does, the card waits instead of failing.
  throw new Error('waiting for the mouse to send its level');
}

module.exports = { id: 'msi-gm41', matches, readBattery, parseFrame };
