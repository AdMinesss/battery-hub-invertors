const test = require('node:test');
const assert = require('node:assert');
const corsair = require('../src/main/hid/drivers/corsair-nxp');
const { detectDriver } = require('../src/main/hid/drivers');

const frame = (bytes) => [...bytes, ...new Array(64 - bytes.length).fill(0)];
const ch = (usagePage, usage) => ({ usagePage, usage, path: `${usagePage}:${usage}` });
// The owner's receiver (issue #387).
const receiver = { vendorId: 0x1b1c, productId: 0x1b50, channels: [ch(0x0c, 1), ch(1, 6), ch(0xffc0, 2), ch(0xffc2, 4), ch(0xffc2, 3), ch(1, 0x80)] };

test('K63 Wireless: the receiver goes to the Corsair NXP reader', () => {
  assert.equal(detectDriver(receiver).id, 'corsair-nxp');
});

test('K63 Wireless: the scan frame (iCUE "High") is 100 % on battery; the other steps follow ckb-next', () => {
  assert.deepEqual(corsair.parseBattery(frame([0x0e, 0x50, 0x00, 0x00, 0x04, 0x01])), { capacity: 100, charging: false });
  assert.deepEqual(corsair.parseBattery(frame([0x0e, 0x50, 0x00, 0x00, 0x03, 0x01])), { capacity: 50, charging: false });
  assert.deepEqual(corsair.parseBattery(frame([0x0e, 0x50, 0x00, 0x00, 0x01, 0x02])), { capacity: 15, charging: true });
  assert.deepEqual(corsair.parseBattery(frame([0x0e, 0x50, 0x00, 0x00, 0x04, 0x03])), { capacity: 100, charging: false });
});

test('K63 Wireless: other frames and out-of-range values give nothing', () => {
  assert.equal(corsair.parseBattery(frame([0x0e, 0x51, 0x00, 0x00, 0x02, 0x00])), null);
  assert.equal(corsair.parseBattery(frame([0x03, 0x00, 0x00, 0x00, 0x08])), null);
  assert.equal(corsair.parseBattery(frame([0x0e, 0x50, 0x00, 0x00, 0x00, 0x01])), null);
  assert.equal(corsair.parseBattery(frame([0x0e, 0x50, 0x00, 0x00, 0x05, 0x01])), null);
  assert.equal(corsair.parseBattery(frame([0x0e, 0x50, 0x00, 0x00, 0x04, 0x00])), null);
});
