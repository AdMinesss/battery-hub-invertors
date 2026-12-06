const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');

// Captured on a real AJ179 V2 by thumb2086 (PR #353), mouse on its battery.
const BATTERY = [0x10, 0x00, 0x01, 0x0b, 0x4e, 0x36, 0x32, 0x34, 0x84, 0x01, 0x11, 0x01, 0x00, 0x5f, 0x01,
  ...new Array(16).fill(0), 0xe1];
const CHARGING = [...BATTERY.slice(0, 12), 0x01, 0x64, ...BATTERY.slice(14, 31), 0xe7];

const receiver = { vendorId: 0x249a, productId: 0x5c2f, product: 'Wireless-Receiver', channels: [
  { path: 'mi_00', usagePage: 0x0001, usage: 2, interface: 0 },
  { path: 'mi_01', usagePage: 0x0001, usage: 6, interface: 1 },
  { path: 'mi_02', usagePage: 0x0001, usage: null, interface: 2 },
] };

// Captured on a VALKYRIE VK M3 ("M220") by its owner on Windows (issue #405), 67 %, not charging.
const VALKYRIE = [0x10, 0x00, 0x01, 0x0b, 0x4d, 0x32, 0x32, 0x30, 0x84, 0x01, 0x11, 0x01, 0x00, 0x43, 0x01,
  ...new Array(16).fill(0), 0xbc];
const STATUS = [0x00, 0x02, 0xff, ...new Array(29).fill(0)];

test('AJ179 V2: report 0 + 0x10 in 32 bytes first, the bare 32-byte 0x10 as the fallback', () => {
  const entry = table.find(receiver);
  assert.equal(entry.name, 'AJAZZ AJ179 V2');
  assert.deepEqual(entry.channel, { interface: 2 });
  const r = entry.steps[0].request;
  assert.equal(r.length, 33);
  assert.deepEqual(r.slice(0, 2), [0x00, 0x10]);
  assert.ok(r.slice(2).every((b) => b === 0));
  const f = entry.fallbackSteps[0].request;
  assert.equal(f.length, 32);
  assert.equal(f[0], 0x10);
  assert.ok(f.slice(1).every((b) => b === 0));
});

test('AJ179 V2: the VALKYRIE VK M3 reply reads 67 %, the status frame is skipped', () => {
  const entry = table.find(receiver);
  assert.deepEqual(entry.steps[0].parse(VALKYRIE), { capacity: 67, charging: false });
  assert.equal(entry.steps[0].parse(STATUS), null);
  assert.deepEqual(entry.fallbackSteps[0].parse(VALKYRIE), { capacity: 67, charging: false });
});

test('AJ179 V2: level byte 13, charging byte 12 bit 0, other frames skipped', () => {
  const parse = table.find(receiver).steps[0].parse;
  assert.deepEqual(parse(BATTERY), { capacity: 95, charging: false });
  assert.deepEqual(parse(CHARGING), { capacity: 100, charging: true });
  assert.equal(parse([0x12, 0x02, 0xff, ...new Array(29).fill(0)]), null);
  assert.equal(parse([0x10, 0x00, 0x01]), null);
  assert.equal(parse([...BATTERY.slice(0, 13), 0x00, ...BATTERY.slice(14)]), null);
  assert.equal(parse([...BATTERY.slice(0, 13), 0xff, ...BATTERY.slice(14)]), null);
});
