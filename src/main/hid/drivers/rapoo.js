// Rapoo's second-generation VT mice (24ae:1413, 24ae:1417; issues #51, #197), as rapoo-tray
// (Iris-0109, checked on hardware), FerrisPulse and pedro3z0/rapoo-software-linux read them. The
// mouse sends input report 7 on 0xFF00/0x0002 by itself every few seconds while it moves:
//   07 <link: 0x2_ dongle, 0x1_ cable> <dpi stage> <dpi x> <dpi y> <flags> <percent> ...
// charging is bit 1 of the flags. To make it send one now, "unlock" 06 A5 A3 (33 bytes) is written on
// 0xFF00/0x000E. Feature report 0x2B is never read: on Rapoo it drops the link until a replug.
const session = require('../session');

const VENDOR = 0x24ae;
// 14a9 (VT9 Pro V2) and 4613 (the VT7 on its cable) push the same report 7 (HaloBattery rapoo.py,
// #193 and #235 on a VT7). 14a1 is the VT0 Air MAX's dongle and 46a1 the mouse on its cable (issue #388):
// Rapoo's own web driver (hub.rapoo.cn, driver "VT_nrf54L") reads its report 7 the same way, percent at
// f[8], and pedro3z0/rapoo-software-linux saw it every ~3 s on a 14a1.
// Rapoo's Telink mice (the MT760 family) push a different frame on the same channel, report 0xBB:
//   BB B0 <mode> <cpi> <cpi> <valid> <percent> ...
// Rapoo's AHUB web driver (Telink8273_Mouse, as X-Battery quotes it) only listens for it: byte 5 = 1 means
// byte 6 is the level, 0 that it isn't. MyFinder captured BB B0 01 40 06 01 58 (88 %) from an MT760
// receiver (1870); the MT760PRO NearLink receiver 186a (issue #413) sent BB B0 02 00 00 01 31 01 at 49 %
// (owner: 50 %). Nothing is written to these. Charging isn't known for this frame. Not confirmed on hardware.
// Rapoo's V700DIY keyboards push a third frame on the same channel, report 0xBD, about every 5 s:
//   BD 01 00 6E 64 64 00 <state: 01 battery, 02 charging> <percent> <15 changing bytes>
// The V700DIY-98's receiver 1905 (issue #439): its owner's Set up profile reads byte 8 of this 24-byte
// report and shows the right level (86 %); so does the V700-DIY 87's owner for receiver 1906 (issue #446,
// 69 %). The layout and the charging byte are from
// Wireless-Device-Battery-Monitor (rapoo_v700.rs, captured live on a V700DIY-75, receiver 1907).
// Rapoo's web driver was not reachable here. Nothing is written. The built-in read is not confirmed on hardware.
const LISTEN_ONLY = new Set([0x186a, 0x1905, 0x1906]);
const PRODUCTS = new Set([0x1413, 0x1417, 0x14a1, 0x14a9, 0x4613, 0x46a1, ...LISTEN_ONLY]);
const UNLOCK = [0x06, 0xa5, 0xa3].concat(new Array(30).fill(0));
const TIMEOUT_MS = 4000;
// The VT3 MAX (1417, issue #285) sends report 7 only every 6-10 s while idle, as
// Wireless-Device-Battery-Monitor measured on one (rapoo.rs, issue #424 there), so it is heard longer.
const SLOW_PUSHERS = new Set([0x1417, 0x186a, 0x1905, 0x1906]); // 186a: one frame in three ~10 s scan windows; 1905/1906: ~5 s
const SLOW_TIMEOUT_MS = 10500;
const RARE_PUSHERS = new Set([0x186a]);
const REPOKE_MS = 1000;

const statusChannel = (d) => d.channels.find((c) => c.usagePage === 0xff00 && c.usage === 0x02);
const commandChannel = (d) => d.channels.find((c) => c.usagePage === 0xff00 && c.usage === 0x0e);

function matches(d) {
  return d.vendorId === VENDOR && PRODUCTS.has(d.productId) && !!statusChannel(d);
}

function parseStatus(f) {
  if (f.length >= 7 && f[0] === 0xbb && f[1] === 0xb0) return f[5] === 1 && f[6] >= 1 && f[6] <= 100 ? { capacity: f[6] } : null;
  if (f.length >= 9 && f[0] === 0xbd) return (f[7] === 1 || f[7] === 2) && f[8] >= 1 && f[8] <= 100 ? { capacity: f[8], charging: f[7] === 2 } : null;
  if (f.length < 9 || f[0] !== 0x07) return null;
  const link = f[1] & 0xf0;
  if (link !== 0x10 && link !== 0x20) return null;
  if (f[8] < 2 || f[8] > 100) return null; // reads 0 or 1 for a moment after plugging in
  return { capacity: f[8], charging: !!(f[7] & 0x02) };
}

async function readBattery(d) {
  const status = statusChannel(d);
  if (!status) throw new Error('no status channel');
  const dev = await session.acquire(status.path);
  // The mouse also reports on its own, so the newest report waiting is a reading too.
  const queued = (await session.readQueued(status.path, dev)).map(parseStatus).filter(Boolean);
  if (queued.length) return queued[queued.length - 1];
  const command = LISTEN_ONLY.has(d.productId) ? null : commandChannel(d);
  const out = command ? await session.acquire(command.path) : null;
  const deadline = Date.now() + (SLOW_PUSHERS.has(d.productId) ? SLOW_TIMEOUT_MS : TIMEOUT_MS);
  let nextPoke = 0;
  while (Date.now() < deadline) {
    if (out && Date.now() >= nextPoke) {
      await session.write(command.path, out, UNLOCK);
      nextPoke = Date.now() + REPOKE_MS;
    }
    const reading = parseStatus(await session.read(status.path, dev, 100));
    if (reading) return reading;
  }
  // The MT760PRO (186a) sends its level only now and then (issue #413: one frame while it was switched off
  // and on during a scan, nothing for minutes on the card), and nothing asks it for one: Rapoo's own web
  // driver only listens too (read 2026-12-09). Until it sends one, the card waits instead of failing.
  if (RARE_PUSHERS.has(d.productId)) throw new Error('waiting for the mouse to send its level');
  throw new Error('mouse is not answering');
}

module.exports = { id: 'rapoo', matches, readBattery, parseStatus, UNLOCK };
