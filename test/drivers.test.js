const test = require('node:test');
const assert = require('node:assert');
const mchose = require('../src/main/hid/drivers/mchose');
const { toPercent } = require('../src/main/hid/scale');

// ---------- MCHOSE V9 Turbo+ headset frame parsing ----------
// Frame (M HUB, profile V9_TURBO): 55 65 <level> <state>; state 2 on battery, 3 charging, 4 full,
// 0x1A asleep or off.

const frame = (level, state, cmd = 0x65) => [0x55, cmd, level, state];

test('mchose: matches only its own VID/PID', () => {
  assert.equal(mchose.matches({ vendorId: 0x3837, productId: 0x600a }), true);
  assert.equal(mchose.matches({ vendorId: 0x3837, productId: 0x0001 }), false);
  assert.equal(mchose.matches({ vendorId: 0x0000, productId: 0x600a }), false);
});

test('mchose: reads the level and the headset’s own charging state', () => {
  assert.deepEqual(mchose.parseFrame(frame(0x1e, 2)), { capacity: 30, charging: false, voltageMv: null, raw: frame(0x1e, 2) });
  assert.equal(mchose.parseFrame(frame(55, 3)).charging, true);
  assert.deepEqual(mchose.parseFrame(frame(100, 4)), { capacity: 100, charging: false, voltageMv: null, raw: frame(100, 4) });
  assert.equal(mchose.parseFrame(frame(2, 2)).capacity, 2, 'a low level is a level');
});

test('mchose: ignores frames that are not battery frames', () => {
  assert.equal(mchose.parseFrame([0x56, 0x65, 87, 2]), null);
  assert.equal(mchose.parseFrame(frame(1, 0, 0x11)), null, '55 11: audio mode, not battery');
  assert.equal(mchose.parseFrame(frame(87, 9)), null, 'unknown state');
});

test('mchose: asleep or off is not a level', () => {
  assert.equal(mchose.parseFrame(frame(0, 0x1a)), null);
  assert.equal(mchose.parseFrame(frame(40, 0x1a)), null);
  assert.equal(mchose.parseFrame(frame(0, 2)), null);
});

test('mchose: rejects out-of-range levels', () => {
  assert.equal(mchose.parseFrame(frame(101, 2)), null);
});

// ---------- calibrated (generic) scaling ----------

test('toPercent: maps a raw byte across the calibrated range', () => {
  const profile = { scaleMin: 0, scaleMax: 200 };
  assert.equal(toPercent(0, profile), 0);
  assert.equal(toPercent(100, profile), 50);
  assert.equal(toPercent(200, profile), 100);
});

test('toPercent: handles a non-zero scaleMin', () => {
  const profile = { scaleMin: 100, scaleMax: 200 };
  assert.equal(toPercent(150, profile), 50);
});

test('toPercent: clamps values outside the calibrated range', () => {
  const profile = { scaleMin: 0, scaleMax: 100 };
  assert.equal(toPercent(-5, profile), 0);
  assert.equal(toPercent(255, profile), 100);
});

test('toPercent: falls back to a clamped passthrough when the range is degenerate', () => {
  const profile = { scaleMin: 50, scaleMax: 50 };
  assert.equal(toPercent(42, profile), 42);
  assert.equal(toPercent(160, profile), 100);
});

test('toPercent: rounds to a whole percent', () => {
  assert.equal(toPercent(1, { scaleMin: 0, scaleMax: 3 }), 33);
});
