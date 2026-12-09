const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');
const { detectDriver } = require('../src/main/hid/drivers');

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
