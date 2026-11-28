const test = require('node:test');
const assert = require('node:assert');
const compx = require('../src/main/hid/drivers/compx');
const sinowealth = require('../src/main/hid/drivers/sinowealth');

const ch = (usagePage, usage) => ({ usagePage, usage, path: `${usagePage}:${usage}` });

test('the HELLYBERRY HK75WL keyboard dongle (issue #274) is read as a Compx keyboard receiver', () => {
  const d = { vendorId: 0x379a, productId: 0xa006, channels: [ch(0xff00, 1), ch(1, 6), ch(0xff02, 2), ch(0xff01, 1), ch(0xff02, 1)] };
  assert.equal(compx.matches(d), true);
  assert.equal(compx.matches({ ...d, productId: 0xa007 }), false);
});

test('the Attack Shark R5 Ultra (issue #265) is also asked on its 0xFFA0 collection, after 0xFFFF', () => {
  const r5 = { vendorId: 0x373e, productId: 0x0047, channels: [ch(0x0c, 1), ch(1, 2), ch(0xffff, undefined), ch(0xffa0, 1), ch(1, 6), ch(0xffff, 1)] };
  assert.equal(sinowealth.matches(r5), true);
  assert.deepEqual(sinowealth.channelsOf(r5).map((c) => c.usagePage), [0xffff, 0xffff, 0xffa0]);
  const lamzu = { vendorId: 0x373e, productId: 0x0040, channels: [ch(0xffa0, 1), ch(0xffff, 1)] };
  assert.equal(sinowealth.matches(lamzu), true);
  assert.deepEqual(sinowealth.channelsOf(lamzu).map((c) => c.usagePage), [0xffff]); // unchanged for the others
});
