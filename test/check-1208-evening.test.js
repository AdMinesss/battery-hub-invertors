const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');
const { detectDriver } = require('../src/main/hid/drivers');
const { pad } = require('../src/main/hid/drivers/exchange');
const { IDS } = require('../src/main/hid/unconfirmed');

const frame = (bytes) => pad(bytes, 64);
const ch = (usagePage, usage, iface) => ({ usagePage, usage, interface: iface, path: `${usagePage}:${usage}:${iface}` });

test('ASUS ROG Chakram (#437): 12 07 like the other ROG mice, level in quarters', () => {
  const rx = table.find({ vendorId: 0x0b05, productId: 0x18e5 });
  const cable = table.find({ vendorId: 0x0b05, productId: 0x18e3 });
  assert.ok(rx && cable);
  assert.equal(cable.wired, true);
  assert.ok([...IDS].includes('0b05:18e5') && [...IDS].includes('0b05:18e3'));
  assert.deepEqual(rx.steps[0].request.slice(0, 3), [0x00, 0x12, 0x07]);
  // The reporter's mouse was at 50 %: level 2 of 4.
  assert.deepEqual(rx.steps[0].parse(frame([0x12, 0x07, 0, 0, 2, 0, 0, 0, 0, 0])), { capacity: 50, charging: false });
  assert.deepEqual(cable.steps[0].parse(frame([0x12, 0x07, 0, 0, 4, 0, 0, 0, 0, 1])), { capacity: 100, charging: true });
  assert.equal(rx.steps[0].parse(frame([0x12, 0x07, 0, 0, 50, 0, 0, 0, 0, 0])), null);
  // The Chakram X still reads percent.
  assert.deepEqual(table.find({ vendorId: 0x0b05, productId: 0x1a1a }).steps[0].parse(frame([0x12, 0x07, 0, 0, 64, 0, 0, 0, 0, 0])), { capacity: 64, charging: false });
  const channels = [ch(0x000c, 1, 0), ch(0x0001, 0x80, 0), ch(0xff00, 1, 0), ch(0xff01, 1, 0), ch(0x0001, 5, 0), ch(0x0001, 6, 0)];
  assert.equal(detectDriver({ vendorId: 0x0b05, productId: 0x18e5, channels }).id, 'tabled');
});
