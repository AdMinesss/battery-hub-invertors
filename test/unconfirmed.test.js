const test = require('node:test');
const assert = require('node:assert');
const { hardwareOf, isUnconfirmed, IDS } = require('../src/main/hid/unconfirmed');

test('unconfirmed: a saved USB device id maps to its hardware id', () => {
  assert.equal(hardwareOf('14391:24595:'), '3837:6013');
  assert.equal(hardwareOf('6940:6992:ABC123'), '1b1c:1b50');
  assert.equal(hardwareOf('bt:AA:BB'), null);
  assert.equal(hardwareOf(undefined), null);
});

test('unconfirmed: the R9 and the K63 Wireless are asked about, a confirmed V9 Turbo+ is not', () => {
  assert.equal(isUnconfirmed('14391:24595:'), true);
  assert.equal(isUnconfirmed('6940:6992:'), true);
  assert.equal(isUnconfirmed('14391:24586:'), false); // 3837:600a, tested on real hardware
  for (const id of IDS) assert.match(id, /^[0-9a-f]{4}:[0-9a-f]{4}$/);
});
