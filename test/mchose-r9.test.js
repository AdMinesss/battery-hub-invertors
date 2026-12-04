const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');

// Frames from the owner's scan (issue #386), the headset at about 80 %; padded to 64 bytes.
const frame = (bytes) => [...bytes, ...new Array(64 - bytes.length).fill(0)];
const REPLY = frame([0x55, 0xaa, 0x01, 0x01, 0x03, 0x00, 0x01, 0x0b, 0x01, 0x4b, 0x42]);
const PUSH = frame([0x55, 0xaa, 0x01, 0x01, 0x03, 0x00, 0x04, 0x22, 0x01, 0x4b, 0x6e]);
const ASLEEP = frame([0x55, 0xaa, 0x01, 0x01, 0x03, 0x00, 0x04, 0x22, 0x00, 0xff, 0xdb]);
const EQ_MODE = frame([0x55, 0xaa, 0x01, 0x01, 0x02, 0x00, 0x01, 0x0c, 0x00, 0x0e]);
const FIRMWARE = frame([0x55, 0xaa, 0x01, 0x01, 0x06, 0x00, 0x06, 0x00, 0x80, 0x00, 0x00, 0x00, 0x18, 0x99]);

const r9 = { vendorId: 0x3837, productId: 0x6013, product: 'MCHOSE R9', channels: [
  { path: 'a', usagePage: 0xff07, usage: 0x0222 },
  { path: 'b', usagePage: 0x000c, usage: 1 },
  { path: 'c', usagePage: 0x000b, usage: 5 },
] };

test('MCHOSE R9: read with the MC battery request on ff07:0222', () => {
  const entry = table.find(r9);
  assert.equal(entry.name, 'MCHOSE R9');
  assert.deepEqual(entry.channel, { usagePage: 0xff07, usage: 0x0222 });
  assert.deepEqual(entry.steps[0].request.slice(0, 9), [0x55, 0xaa, 0x01, 0x00, 0x01, 0x00, 0x01, 0x0b, 0x00]);
});

test('MCHOSE R9: the scan frames give 75 %, asleep, and nothing for the other messages', () => {
  const { parse } = table.find(r9).steps[0];
  assert.deepEqual(parse(REPLY), { capacity: 75, charging: false });
  assert.deepEqual(parse(PUSH), { capacity: 75, charging: false });
  assert.equal(parse(ASLEEP).offline, true);
  assert.equal(parse(EQ_MODE), null);
  assert.equal(parse(FIRMWARE), null);
});
