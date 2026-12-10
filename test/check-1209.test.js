const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');
const { detectDriver } = require('../src/main/hid/drivers');
const rapoo = require('../src/main/hid/drivers/rapoo');

const frame = (bytes) => [...bytes, ...new Array(64 - bytes.length).fill(0)];

test('MCHOSE V9 Turbo 3837:600d (#442): asked 55 65 01 on ff90, the owner\'s scan frames', () => {
  const dev = { vendorId: 0x3837, productId: 0x600d, product: 'MCHOSE V9 Turbo', channels: [
    { path: 'a', usagePage: 0xff21, usage: 1 }, { path: 'b', usagePage: 0xff90, usage: 1 }, { path: 'c', usagePage: 0x000c, usage: 1 },
  ] };
  const entry = table.find(dev);
  assert.equal(entry.name, 'MCHOSE V9 Turbo');
  assert.equal(detectDriver(dev).id, 'tabled');
  const { request, parse } = entry.steps[0];
  assert.deepEqual(request.slice(0, 3), [0x55, 0x65, 0x01]);
  assert.deepEqual(parse(frame([0x55, 0x65, 0x32, 0x02])), { capacity: 50, charging: false }); // owner: 50 %
  assert.equal(parse(frame([0x55, 0x65, 0x00, 0x1a])).offline, true);
  for (const other of [[0x55, 0x22, 0x02, 0x04], [0x55, 0x22, 0x04, 0x05], [0x55, 0x11, 0x01, 0x00]]) assert.equal(parse(frame(other)), null);
});

test('Rapoo V700DIY-98 24ae:1905 (#439): listens for report BD, level byte 8, state byte 7', () => {
  const channels = [{ path: 's', usagePage: 0xff00, usage: 0x02 }, { path: 'k', usagePage: 0x0001, usage: 0x06 }];
  assert.equal(detectDriver({ vendorId: 0x24ae, productId: 0x1905, product: 'Rapoo 2.4G Wireless Device', channels }).id, 'rapoo');
  const bd = (state, level) => [0xbd, 0x01, 0x00, 0x6e, 0x64, 0x64, 0x00, state, level, ...new Array(15).fill(0x5a)];
  assert.deepEqual(rapoo.parseStatus(bd(1, 86)), { capacity: 86, charging: false }); // owner's profile: byte 8 of 24 = 86 %
  assert.deepEqual(rapoo.parseStatus(bd(2, 0x4a)), { capacity: 74, charging: true }); // V700DIY-75 capture (WDBM)
  assert.equal(rapoo.parseStatus(bd(0, 50)), null);
  assert.equal(rapoo.parseStatus(bd(1, 0)), null);
  assert.equal(rapoo.parseStatus(bd(1, 101)), null);
});

test('Rapoo V700-DIY 87 24ae:1906 (#446): same BD frame, listen only', () => {
  const channels = [{ path: 's', usagePage: 0xff00, usage: 0x02 }, { path: 'k', usagePage: 0x0001, usage: 0x06 }];
  assert.equal(detectDriver({ vendorId: 0x24ae, productId: 0x1906, product: 'Rapoo 2.4G Wireless Device', channels }).id, 'rapoo');
  const bd = (state, level) => [0xbd, 0x01, 0x00, 0x6e, 0x64, 0x64, 0x00, state, level, ...new Array(15).fill(0x5a)];
  assert.deepEqual(rapoo.parseStatus(bd(1, 69)), { capacity: 69, charging: false }); // owner's profile: byte 8 of 24 = 69 %
});

test('NuPhy fallback read checks offset 0x20, not the product id the runner passes (PR #450)', () => {
  const nuphy = table.find({ vendorId: 0x19f5, productId: 0xa011, channels: [{ path: 'a', usagePage: 1, usage: null }] });
  const f = [0xaa, 0x05, 0x00, 0x00, 0x01, 0x20, 0x00, 0x00, 0x80 | 42].concat(new Array(55).fill(0));
  f[3] = f.slice(4).reduce((a, b) => a + b, 0) & 0xff;
  assert.deepEqual(nuphy.fallbackSteps[0].parse(f, 0xa011, {}), { capacity: 42, charging: true });
});

test('MCHOSE G3 V2 Pro 3837:4245 (#443): yjx gmouse read on FF01/0x0010', () => {
  const yjx = require('../src/main/hid/drivers/yjx');
  // the reporter's channels
  const channels = [[0x0001, 0x06], [0x0001, 0x02], [0xff01, 0x10], [0x000c, 0x01], [0x0001, 0x80], [0xffa5, 0x88], [0xff05, 0x02], [0xff06, 0x02]]
    .map(([usagePage, usage], i) => ({ path: `p${i}`, usagePage, usage }));
  for (const productId of [0x4245, 0x418c]) {
    assert.equal(detectDriver({ vendorId: 0x3837, productId, product: 'YJX-CHIP MCHOSE G3 V2 Pro', manufacturer: 'YJX-CHIP', channels }).id, 'yjx');
  }
  assert.deepEqual(yjx.parseReply(frame([0xaa, 0x30, 0, 0, 0, 0, 0, 0, 80, 0])), { capacity: 80, charging: false });
  assert.deepEqual(yjx.parseReply(frame([0xaa, 0x30, 0, 0, 0, 0, 0, 0, 89, 1])), { capacity: 89, charging: true });
});

test('Ninjutso TEN 093a:eb01 (#445): feature 6, 06 12 level / 06 11 charging, value at byte 8', () => {
  const channels = [[0x000c, 1], [0x0001, 0x80], [0xff00, 1], [0xff01, 1], [0xff02, 1], [0x0001, 2], [0x0001, 6]]
    .map(([usagePage, usage], i) => ({ path: `p${i}`, usagePage, usage }));
  const entry = table.find({ vendorId: 0x093a, productId: 0xeb01, product: 'Ninjutso Ten Air', channels });
  assert.equal(entry.name, 'Ninjutso TEN');
  const [online, level, charge] = entry.steps;
  assert.deepEqual(online.request.slice(0, 5), [0x06, 0x13, 0x00, 0x00, 0x01]);
  assert.deepEqual(level.request.slice(0, 5), [0x06, 0x12, 0x00, 0x00, 0x01]);
  const r = (cmd, v) => [0x06, cmd, 0, 0, 1, 0, 0, 0, v, 0, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(level.parse(r(0x12, 15)), { capacity: 15 }); // owner: 15 %
  assert.equal(level.parse(new Array(16).fill(0)), null); // the scan's all-zero report 6
  assert.deepEqual(charge.parse(r(0x11, 1)), { charging: true });
});

test('ATK YOGO 75 PRO dongle 373b:11ff: AA 10 then AA 30, level at byte 8 (ATK HUB, #444)', () => {
  const table = require('../src/main/hid/drivers/table');
  const yogo = table.find({ vendorId: 0x373b, productId: 0x11ff, channels: [] });
  assert.equal(yogo.name, 'ATK YOGO 75 PRO (dongle)');
  assert.deepEqual(yogo.steps[0].request.slice(0, 8), [0x00, 0xaa, 0x10, 0, 0, 0, 0x01, 0x00]);
  assert.equal(yogo.steps[0].request.length, 33);
  assert.deepEqual(yogo.steps[1].request.slice(0, 8), [0x00, 0xaa, 0x30, 0, 0, 0, 0x02, 0x00]);
  const reply = (code, b2, level, state) => { const f = new Array(32).fill(0); f[0] = 0xaa; f[1] = 0x30; f[2] = b2; f[5] = code; f[8] = level; f[9] = state; return f; };
  assert.deepEqual(yogo.steps[0].parse(reply(0x01, 0, 0, 0)), {});
  assert.deepEqual(yogo.steps[1].parse(reply(0x02, 0, 51, 1)), { capacity: 51, charging: false });
  assert.deepEqual(yogo.steps[1].parse(reply(0x02, 0, 80, 2)), { capacity: 80, charging: true });
  assert.equal(yogo.steps[1].parse(reply(0x02, 0xff, 0, 0)).offline, true);
  assert.equal(yogo.steps[1].parse(reply(0x01, 0, 51, 1)), null); // the start's reply is not the level
});

test('Rapoo MT760PRO 186a: no frame yet means waiting, not a failure (#413)', () => {
  const { isExpectedFailure } = require('../src/main/diagnostics');
  assert.equal(isExpectedFailure('waiting for the mouse to send its level', false), true);
  assert.match(require('fs').readFileSync(require.resolve('../src/main/hid/drivers/rapoo'), 'utf8'), /RARE_PUSHERS = new Set\(\[0x186a\]\)/);
});

test('DAREU 2.4G receiver 260d:0042: TG battery read on feature report 0 (dr.dareu.com, #434)', () => {
  const t = require('../src/main/hid/drivers/table');
  const dareu = t.find({ vendorId: 0x260d, productId: 0x0042, channels: [] });
  const step = dareu.steps[0];
  assert.equal(step.via, 'feature');
  assert.deepEqual(step.request.slice(0, 5), [0x00, 0x10, 0x03, 0x07, 0x80]);
  const reply = (status, level) => { const f = new Array(65).fill(0); f[1] = 0x12; f[2] = 3; f[3] = 7; f[4] = 0x80; f[7] = status; f[8] = level; return f; };
  assert.deepEqual(step.parse(reply(0, 87)), { capacity: 87, charging: false });
  assert.deepEqual(step.parse(reply(1, 60)), { capacity: 60, charging: true });
  assert.equal(step.parse(reply(0, 0)).offline, true);
  const bad = reply(0, 87); bad[1] = 0x11;
  assert.equal(step.parse(bad), null);
});
