// CORSAIR K63 Wireless on its USB receiver (1b1c:1b50, issue #387): Corsair's older (NXP) protocol,
// as ckb-next reads it (nxp_proto.h CMD_GET 0x0e, FIELD_BATTERY 0x50; device.c nxp_get_battery_info):
//   request  0e 50                          report 0x0e, "get field: battery"
//   answer   0e 50 00 00 <level> <status>   level 0-4 (ckb-next: 0, 15, 30, 50, 100 %),
//                                           status 1 on battery, 2 charging, 3 charged
// The owner's scan (iCUE showing "High") caught 0e 50 00 00 04 01 on the receiver's ffc2:0003 collection,
// which is level 4 (High) on battery. iCUE itself shows only High, Medium and Low for this keyboard, so
// the level is coarse. Answers to iCUE's own asking arrive here too, so what came since the last poll
// is read first; then the receiver is asked on each ffc2 collection Windows takes the write on.
// Not confirmed on hardware yet.
const session = require('../session');

const VENDOR = 0x1b1c;
const PRODUCTS = new Set([0x1b50]);
const GET = 0x0e;
const BATTERY = 0x50;
const LEVELS = [0, 15, 30, 50, 100];
const ANSWER_WAIT_MS = 1500;
const READ_SLICE_MS = 100;

const listenChannel = (d) => d.channels.find((c) => c.usagePage === 0xffc2 && c.usage === 0x03) || null;
const askChannels = (d) => [0x04, 0x03]
  .map((usage) => d.channels.find((c) => c.usagePage === 0xffc2 && c.usage === usage)).filter(Boolean);

function matches(d) {
  return d.vendorId === VENDOR && PRODUCTS.has(d.productId) && !!listenChannel(d);
}

function parseBattery(f) {
  if (!f || f.length < 6 || f[0] !== GET || f[1] !== BATTERY) return null;
  const level = f[4];
  const status = f[5];
  if (level < 1 || level > 4 || status < 1 || status > 3) return null;
  return { capacity: LEVELS[level], charging: status === 2 };
}

const latestOf = (frames) => frames.reduce((last, f) => parseBattery(f) || last, null);

async function readBattery(d) {
  const channel = listenChannel(d);
  if (!channel) throw new Error('no command channel');
  const dev = await session.acquire(channel.path);
  const heard = latestOf(await session.readQueued(channel.path, dev));
  if (heard) return heard;

  let written = false;
  let lastError = null;
  for (const target of askChannels(d)) {
    try {
      const handle = target.path === channel.path ? dev : await session.acquire(target.path);
      await session.write(target.path, handle, [GET, BATTERY]);
      written = true;
      break;
    } catch (e) {
      lastError = e;
    }
  }
  if (!written) throw lastError || new Error('no command channel');

  const deadline = Date.now() + ANSWER_WAIT_MS;
  while (Date.now() < deadline) {
    const reading = parseBattery(await session.read(channel.path, dev, READ_SLICE_MS));
    if (reading) return reading;
  }
  throw new Error('keyboard is not answering');
}

module.exports = { id: 'corsair-nxp', matches, readBattery, parseBattery };
