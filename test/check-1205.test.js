const test = require('node:test');
const assert = require('node:assert');
const { detectDriver } = require('../src/main/hid/drivers');
const table = require('../src/main/hid/drivers/table');
const rapoo = require('../src/main/hid/drivers/rapoo');

const ch = (usagePage, usage) => ({ usagePage, usage, path: `${usagePage}:${usage}` });

test('Rapoo VT0 Air MAX: its dongle 14a1 and cable 46a1 are read like the other VT mice (issue #388)', () => {
  // The collections from the owner's scan.
  const channels = [ch(1, 6), ch(0x0c, 1), ch(0xff00, 0x12), ch(0xff00, 2), ch(0xff00, 1), ch(1, 0x80), ch(0xff00, 0x0e),
    ch(0xff00, 0x0f), ch(0xff00, 0x10), ch(1, 2), ch(0xff00, 0x11)];
  assert.equal(detectDriver({ vendorId: 0x24ae, productId: 0x14a1, channels }).id, 'rapoo');
  assert.equal(detectDriver({ vendorId: 0x24ae, productId: 0x46a1, channels }).id, 'rapoo');
  assert.deepEqual(rapoo.parseStatus([0x07, 0x20, 1, 0x20, 0x03, 0x20, 0x03, 0x00, 64]), { capacity: 64, charging: false });
});

const cf2 = { vendorId: 0x03f0, productId: 0x0ac1, product: 'HyperX Cloud Flight 2 Wireless', channels: [
  ch(0xff13, 1), ch(0x0c, 1), ch(0x0b, 5), ch(0xff90, 0xff00)] };
const frame = (bytes) => [...bytes, ...new Array(64 - bytes.length).fill(0)];

test('HyperX Cloud Flight 2: 50 02 on ff90:ff00, 51 02 answer and FB 13 push (issue #150)', () => {
  const entry = table.find(cf2);
  assert.equal(entry.name, 'HyperX Cloud Flight 2 Wireless');
  assert.deepEqual(entry.channel, { usagePage: 0xff90, usage: 0xff00 });
  const { request, parse } = entry.steps[0];
  assert.deepEqual(request, [0x50, 0x02]);
  assert.deepEqual(parse(frame([0x51, 0x02, 59, 0x00])), { capacity: 59, charging: false });
  assert.deepEqual(parse(frame([0x51, 0x02, 80, 0x01])), { capacity: 80, charging: true });
  assert.deepEqual(parse(frame([0xfb, 0x13, 0x00, 42])), { capacity: 42 });
  // The link pushes from the owner's scan carry no level.
  assert.equal(parse(frame([0xfb, 0x0a, 0x01])), null);
  assert.equal(parse(frame([0xfb, 0x0a, 0x00])), null);
});

test('NACODEX: a refused unnumbered request is sent again as report F0 30 01, as NACODEX\'s own driver asks (issue #299)', async () => {
  const exchange = require('../src/main/hid/drivers/exchange');
  const original = exchange.exchange;
  const driverPath = require.resolve('../src/main/hid/drivers/yjx');
  const cached = require.cache[driverPath];
  const sent = [];
  exchange.exchange = async (channel, request, accept) => {
    sent.push(request[0]);
    if (request[0] !== 0xf0) throw new Error('Cannot write to hid device');
    assert.equal(request.length, 64);
    assert.deepEqual(request.slice(0, 4), [0xf0, 0x30, 0x01, 0x00]);
    return accept([0xf0, 0x30, 0, 0, 0, 0, 0, 0, 57, 0]);
  };
  delete require.cache[driverPath];
  try {
    const yjx = require(driverPath);
    const nacodex = { vendorId: 0xa8a5, productId: 0x2167, product: 'NACODEX 2.4G', channels: [{ path: 'nx', usagePage: 0xff01, usage: 0x10 }] };
    assert.deepEqual(await yjx.readBattery(nacodex), { capacity: 57, charging: false });
    assert.deepEqual(sent, [0x00, 0xf0]);
    sent.length = 0;
    assert.deepEqual(await yjx.readBattery(nacodex), { capacity: 57, charging: false });
    assert.deepEqual(sent, [0xf0], 'the F0 form is remembered for that collection');
    assert.deepEqual(yjx.parseReply([0xf0, 0x30, 0, 0, 0, 0, 0, 0, 90, 1]), { capacity: 90, charging: true });
    assert.equal(yjx.parseReply([0xf0, 0xfa, 0, 0, 0, 0, 0, 0, 90, 1]), null);
  } finally {
    exchange.exchange = original;
    if (cached) require.cache[driverPath] = cached; else delete require.cache[driverPath];
  }
});

test('AJAZZ AJ179 NL P: dongle 642e and cable 6d2e read like the AJ159 NL P (issue #62)', () => {
  const channels = [ch(0xffb1, 1), ch(0xffb2, 1), ch(0xffb3, 1), ch(1, 6), ch(1, 2), ch(0x0c, 1), ch(1, 0x80)];
  const dongle = table.find({ vendorId: 0x7768, productId: 0x642e, product: 'AJAZZ NearLink', channels });
  assert.equal(dongle.family, 'AJAZZ AJ159 NearLink');
  assert.equal(dongle.wired, false);
  assert.equal(table.find({ vendorId: 0x7768, productId: 0x6d2e, product: 'AJAZZ', channels }).wired, true);
});

const kysona = require('../src/main/hid/drivers/kysona');
test('HECATE G3M PRO receiver 35bb:d3fb is read with the 08 04 battery request (issue #391)', () => {
  // The collections from the owner's scan.
  const channels = [ch(1, 6), ch(1, 2), ch(0xff03, 0), ch(0x0c, 1), ch(1, 0x80), ch(0xff02, 2), ch(0xff04, 2)];
  assert.equal(detectDriver({ vendorId: 0x35bb, productId: 0xd3fb, channels }).id, 'kysona');
  assert.equal(kysona.matches({ vendorId: 0x35bb, productId: 0xa228, channels }), false, 'other HECATE ids are not claimed');
});

test('DAREU A950 Air and its receiver are claimed by the Compx-chip reader (issue #392)', () => {
  const channels = [ch(1, 2), ch(0xff05, 0), ch(0xff03, 0), ch(0x0c, 1), ch(1, 0x80), ch(0xff02, 2), ch(0xff04, 2), ch(1, 6)];
  assert.equal(detectDriver({ vendorId: 0x260d, productId: 0x1174, channels }).id, 'kysona');
  assert.equal(detectDriver({ vendorId: 0x260d, productId: 0x1175, channels }).id, 'kysona');
});

test('Icefall PRO G375: I-CHIP battery command 1F on ff87:0020; the scan answer is 100 % (issue #297)', () => {
  const g375 = { vendorId: 0x379a, productId: 0x0921, product: 'Icefall PRO G375', channels: [
    ch(0xff00, 1), ch(1, 6), ch(0x0c, 1), ch(1, 0x80), ch(1, 2), ch(0xff87, 0x20), ch(0xff88, 0x21)] };
  const entry = table.find(g375);
  assert.equal(entry.name, 'Icefall PRO G375 (I-CHIP)');
  const { request, parse } = entry.steps[0];
  assert.deepEqual(request.slice(0, 8), [0x06, 0x1f, 0x00, 0x00, 0x02, 0x21, 0x00, 0x00]);
  assert.deepEqual(parse(frame([0x06, 0x1f, 0x00, 0x00, 0x0a, 0xe3, 0x00, 0x55, 0x64, 0x01])), { capacity: 100, charging: false });
  assert.deepEqual(parse(frame([0x06, 0x1f, 0x00, 0x00, 0x0a, 0xb1, 0x00, 0x55, 0x32, 0x01])), { capacity: 50, charging: true });
  // The other frame from the scan is the link check (command 55), not a level; a refusal (0F) neither.
  assert.equal(parse(frame([0x06, 0x55, 0x00, 0x00, 0x00, 0x55, 0x00, 0x00, 0x01])), null);
  assert.equal(parse(frame([0x06, 0x1f, 0x00, 0x00, 0x0a, 0x00, 0x00, 0x0f, 0x00])), null);
});

test('Redragon M602-KS on 258a:002f: only 05 90, as Redragon\'s own M602-KS software asks; the M690 PRO keeps its link check (issue #271)', () => {
  const channels = [{ usagePage: 0xff00, usage: 1, interface: 1, path: 'r' }, { usagePage: 1, usage: 2, interface: 0, path: 'm' }];
  const m602 = table.find({ vendorId: 0x258a, productId: 0x002f, product: '2.4G Wireless Mouse', channels });
  assert.equal(m602.name, 'Redragon M602-KS');
  assert.equal(m602.steps.length, 1);
  const [status] = m602.steps;
  assert.deepEqual(status.request, [0x05, 0x90, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(status.parse([0x05, 0x90, 0x11, 60, 0, 0, 0, 0]), { capacity: 60, charging: false });
  assert.deepEqual(status.parse([0x05, 0x90, 0x10, 60, 0, 0, 0, 0]), { capacity: 60, charging: true }, '10 = its USB cable is in');
  assert.deepEqual(status.parse([0x05, 0x90, 0x10, 100, 0, 0, 0, 0]), { capacity: 100, charging: false });
  assert.equal(status.parse([0x05, 0x90, 0x12, 60, 0, 0, 0, 0]), null);
  assert.equal(table.find({ vendorId: 0x258a, productId: 0x002f, product: 'M690-PRO', channels }).name, 'Redragon M690 PRO');
});

test('Logitech G321: 24 2B 00 on FF00:0212 interface 3, level at byte 14 of the 27 2B 00 0B answer (issue #84)', () => {
  // The collections from the owner's scan.
  const entry = table.find({ vendorId: 0x046d, productId: 0x0b39, product: 'G321 LIGHTSPEED', channels: [
    ch(0x0c, 1), ch(0xff00, 0x0212), ch(0xff0b, 0x0101)] });
  assert.equal(entry.name, 'Logitech G321');
  assert.deepEqual(entry.channel, { usagePage: 0xff00, usage: 0x0212, interface: 3 });
  const { via, request, parse } = entry.steps[0];
  assert.equal(via, 'feature-input');
  assert.equal(request.length, 67);
  assert.deepEqual(request.slice(0, 4), [0x24, 0x2b, 0x00, 0x00]);
  // The frame recorded at 77 % on hardware (address zeroed), padded to the 61-byte input report.
  const answer = [0x27, 0x2b, 0x00, 0x0b, 0, 0, 0, 0, 0, 0, 0x01, 0x01, 0x01, 0x00, 0x4d, ...new Array(46).fill(0)];
  assert.deepEqual(parse(answer), { capacity: 77 });
  assert.equal(parse([0x27, 0x2b, 0x00, 0x0a, ...answer.slice(4)]), null);
  assert.equal(parse([0x27, 0x2b, 0x00, 0x0b, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0xc8]), null);
});
