const test = require('node:test');
const assert = require('node:assert');
const bx = require('../src/main/hid/drivers/barracuda-x');
const table = require('../src/main/hid/drivers/table');

test('Barracuda X: both dongles match on their vendor collection', () => {
  const dongle = (productId) => ({ vendorId: 0x1532, productId, channels: [{ usagePage: 0xff00, usage: 1, path: 'p' }] });
  assert.ok(bx.matches(dongle(0x0550)));
  assert.ok(bx.matches(dongle(0x0552)));
  assert.ok(!bx.matches(dongle(0x0574)));
  assert.equal(require('../src/main/hid/drivers').detectDriver(dongle(0x0550)).id, 'barracuda-x');
});

test('Barracuda X: CRC-16/XMODEM and the two framings', () => {
  assert.equal(bx.crc16Xmodem([...'123456789'].map((c) => c.charCodeAt(0))), 0x31c3);
  const race = [0x50, 0x41, 0x06, 0x01, 0x01, 0x00, 0x31];
  assert.deepEqual(bx.frameFor(0x0552, race), [0x01, 0x80, 7, ...race]);
  const ys = bx.frameFor(0x0550, race);
  assert.equal(ys.length, 64);
  assert.deepEqual(ys.slice(0, 3), [0x02, 0x80, 7]);
  assert.deepEqual(ys.slice(5, 12), race);
  const check = ys.slice(); check[3] = 0; check[4] = 0;
  assert.equal(bx.crc16Xmodem(check), ys[3] | (ys[4] << 8));
});

test('Barracuda X: the battery reply is found behind a status event, and read off the curve', () => {
  const event = [0x50, 0x49, 0, 0, 0, 0, 0, 0, 2, 0, 0x11, 0x00];
  const answer = [0x50, 0x49, 0, 0, 0, 0, 0, 0, 5, 0, 0x06, 0x85, 0x00, 0xee, 0x0e]; // 3822 mV
  const ys = [0x02, event.length + answer.length, ...event, ...answer];
  const frame = bx.replyIn(0x0550, ys, 0x06, 0x05);
  assert.equal(frame[13] | (frame[14] << 8), 3822);
  assert.equal(bx.replyIn(0x0550, ys, 0x06, 0x06), null);
  assert.ok(bx.replyIn(0x0552, [0x01, 0x80, answer.length, ...answer], 0x06, 0x05));
  assert.equal(bx.toPercent(3822), 38);
  assert.equal(bx.toPercent(3975), 72);
  assert.deepEqual(bx.fromSamples([3822, 3825, 3820]), { capacity: 37, charging: false, voltageMv: 3820 });
  assert.equal(bx.fromSamples([3900, 3940]).charging, true);
});

test('JBL Quantum 350 and 360X receivers are in the table', () => {
  assert.equal(table.find({ vendorId: 0x0ecb, productId: 0x206b }).kind, 'headset');
  assert.ok(table.find({ vendorId: 0x0ecb, productId: 0x20a5 }));
});

test('YJX: a refused request is sent again in its short form (NACODEX, issues #296 #298 #299)', () => {
  const yjx = require('../src/main/hid/drivers/yjx');
  assert.deepEqual(yjx.trimmed(yjx.REQUEST), [0x00, 0x55, 0x30, 0xa5, 0x0b, 0x2e, 0x01, 0x01, 0x01]);
  assert.ok(yjx.matches({ vendorId: 0xa8a5, productId: 0x2167, channels: [{ usagePage: 0xff01, usage: 0x10 }] }));
});

test('Astro A50 Gen 4: a late link reply is not read as 2 % (issue #266)', () => {
  const entry = table.find({ vendorId: 0x9886, productId: 0x002c });
  const battery = entry.steps[1].parse;
  const f = (v) => [0x02, 0x02, 0x01, v, ...new Array(60).fill(0)];
  assert.equal(battery(f(0x02)), null);
  assert.deepEqual(battery(f(0x80 | 64)), { capacity: 64, charging: true });
});
