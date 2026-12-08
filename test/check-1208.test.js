const test = require('node:test');
const assert = require('node:assert');
const { detectDriver } = require('../src/main/hid/drivers');
const table = require('../src/main/hid/drivers/table');
const { IDS } = require('../src/main/hid/unconfirmed');

const ch = (usagePage, usage) => ({ usagePage, usage, path: `${usagePage}:${usage}` });
const frame = (bytes, length = 64) => [...bytes, ...new Array(length - bytes.length).fill(0)];

// The collections from the owner's scan (issue #430): 0001:0005, 0001:0006, 0001:0002, 000c:0001, ffa0:0001.
const superNova = { vendorId: 0x3537, productId: 0x103e, product: 'Controller (GameSir-Dongle)',
  channels: [ch(1, 5), ch(1, 6), ch(1, 2), ch(0x0c, 1), ch(0xffa0, 1)] };

test('GameSir Super Nova receiver 3537:103e: 07 03 0A 01 on ffa0:0001, level at byte 13 (issue #430)', () => {
  assert.equal(detectDriver(superNova).id, 'tabled');
  const entry = table.find(superNova);
  assert.equal(entry.name, 'GameSir Super Nova');
  assert.deepEqual(entry.channel, { usagePage: 0xffa0, usage: 0x01 });
  const { request, parse } = entry.steps[0];
  assert.deepEqual(request, frame([0x07, 0x03, 0x0a, 0x01], 32));
  // The device-info answer (report 06, echoing 0A 01), the owner's 95 %.
  const info = frame([0x06, 0x0e, 0x0a, 0x01]);
  info[13] = 95;
  assert.deepEqual(parse(info), { capacity: 95, charging: false });
  info[13] = 0xff;
  assert.deepEqual(parse(info), { charging: true });
  info[13] = 0;
  assert.equal(parse(info), null);
  // The owner's scan: report 06 frames the controller sends by itself (its state, sticks at 80 80), with the
  // changing bytes as zeros. They don't echo 0A 01, so they are no answer.
  const state = frame([0x06, 0, 0, 0, 0, 0, 0, 0x80, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0x0e, 0x00, 0x65, 0x01, 0x67, 0x14, 0x3f, 0x00, 0x14, 0x3f]);
  assert.equal(parse(state), null);
  assert.equal(IDS.has('3537:103e'), true);
});

test('Redragon King Pro 4K receiver 3554:f54f is already read as a Compx (VXE family) receiver (issue #432)', () => {
  // The collections other projects saw on this receiver: FF02:0002, FF03:0000, FF04:0002.
  const d = { vendorId: 0x3554, productId: 0xf54f, channels: [ch(0xff02, 2), ch(0xff03, 0), ch(0xff04, 2)] };
  assert.equal(detectDriver(d).id, 'kysona');
});
