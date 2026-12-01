const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');
const { pad } = require('../src/main/hid/drivers/exchange');

// Issue check of 2026-12-01 evening.
const entry = (vendorId, productId, product) => table.find({ vendorId, productId, product });
const frame = (bytes) => pad(bytes, 64);

test('ROG Delta II reads CC 12 07 byte 6 and CC 12 08 byte 5, as G-Helper does', () => {
  for (const pid of [0x1afa, 0x1d41, 0x1b84, 0x1ad3]) assert.equal(entry(0x0b05, pid).name, 'ASUS ROG Delta II, Pelta, Cetra SpeedNova');
  const delta = entry(0x0b05, 0x1afa);
  assert.deepEqual(delta.steps[0].request.slice(0, 4), [0xcc, 0x12, 0x07, 0x00]);
  assert.equal(delta.steps[0].request.length, 64);
  // measured on a Delta II (measureer/ROGDeltaTray): sleep 5 min, 79 %, warning 30, prompt on
  assert.deepEqual(delta.steps[0].parse(frame([0xcc, 0x12, 0x07, 0, 0, 0x05, 0x4f, 0x1e, 0x01])), { capacity: 79 });
  assert.equal(delta.steps[0].parse(frame([0xcc, 0x12, 0x07, 0, 0, 0xff, 0xaa])).offline, true);
  assert.equal(delta.steps[0].parse(frame([0xcc, 0xff, 0xaa])).offline, true);
  assert.equal(delta.steps[0].parse(frame([0xcc, 0x12, 0x09, 0, 0, 0x30])), null, 'an event of its own is skipped');
  assert.deepEqual(delta.steps[1].parse(frame([0xcc, 0x12, 0x08, 0, 0, 1])), { charging: true });
  assert.deepEqual(delta.steps[1].parse(frame([0xcc, 0x12, 0x08, 0, 0, 0])), { charging: false });
});

test('Razer Kraken V3 Pro: the 0x24 reply over the dongle serial port, even split after its 04', () => {
  const kraken = require('../src/main/hid/drivers/kraken-serial');
  const { detectDriver } = require('../src/main/hid/drivers');
  assert.equal(detectDriver({ vendorId: 0x1532, productId: 0x052c, channels: [{ usagePage: 0x0c, usage: 1, path: 'a' }] }).id, 'kraken-serial');
  // captured from Synapse (razer-peripherals-protocol 3.6): 30 % on battery
  const reply = [0x04, 0x0e, 0x1c, 0x01, 0xf3, 0xff, 0x00, 0x02, 0x20, 0x24, 0x01, 0x0e, 0xb6, 0x1e, ...new Array(17).fill(0)];
  assert.deepEqual(kraken.parseStatus(reply), { capacity: 30, charging: false });
  const charging = reply.slice(); charging[10] = 0x05; charging[13] = 0x28;
  assert.deepEqual(kraken.parseStatus([0x04, 0xff, 0x01, 0xe8, ...charging]), { capacity: 40, charging: true });
  assert.equal(kraken.parseStatus(reply.slice(0, 20)), null, 'a cut-off reply is not read');
  assert.equal(kraken.parseStatus([0x04, 0xff, 0x01, 0xe9]), null);
});
