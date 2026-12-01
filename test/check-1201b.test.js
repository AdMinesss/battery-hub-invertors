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

test('Barracuda X (2021) 0536 takes the Avnera read; EPOS BTD 800 reads the Capricorn battery datagram', () => {
  assert.match(entry(0x1532, 0x0536).name, /Barracuda X \(2021\)/);
  const epos = entry(0x1395, 0x0382);
  // the request EPOS Gaming Suite sends: kind 4, node 4, body 12 00 03 00 with CRC A5
  assert.deepEqual(epos.steps[0].request, [0x01, 0xeb, 0xfe, 0x01, 0x00, 0x04, 0x00, 0x04, 0x00, 0x04, 0x00, 0xa5, 0x00, 0x12, 0x00, 0x03, 0x00]);
  // captured on the owner's BTD 800 (issue #324) at 100 %
  const seen = frame([0x01, 0xeb, 0xfe, 0x01, 0x00, 0x01, 0x00, 0x04, 0x00, 0x06, 0x00, 0xf8, 0x00, 0x12, 0x00, 0x03, 0x00, 0x64, 0x00]);
  assert.deepEqual(epos.steps[0].parse(seen), { capacity: 100 });
  const bad = seen.slice(); bad[11] = 0x00;
  assert.equal(epos.steps[0].parse(bad), null, 'a wrong CRC is not read');
  const other = frame([0x01, 0xeb, 0xfe, 0x01, 0x00, 0x01, 0x00, 0x04, 0x00, 0x06, 0x00, 0x00, 0x00, 0x0a, 0x00, 0x0c, 0x00, 0x06, 0x00]);
  assert.equal(epos.steps[0].parse(other), null);
  const unreached = frame([0x01, 0xeb, 0xfe, 0x01, 0x00, 0x05, 0x30, 0x01, 0x00, 0x04, 0x00, 0xa5, 0x00, 0x12, 0x00, 0x03, 0x00]);
  assert.equal(epos.steps[0].parse(unreached).offline, true);
});

test('AJAZZ AF82 on 05ac:024f reads 55 AA 80 as AJAZZ mkbms driver does, trying report ids', () => {
  const af82 = entry(0x05ac, 0x024f, '2.4G');
  assert.equal(af82.name, 'AJAZZ AF82 (2.4G dongle)');
  assert.equal(entry(0x05ac, 0x024f, '2.4G Wireless Receiver').name, 'Lofree Flow Lite84', 'the Lofree receiver keeps its entry');
  const step = af82.steps[0];
  assert.deepEqual(step.request, [0x00, 0x55, 0xaa, 0x80]);
  assert.ok(step.reportIds.includes(0) && step.reportIds.includes(1));
  const reply = (flags, pct, id) => { const d = [0x55, 0x01, 0x80, 0x20, flags, pct, 0x02, ...new Array(40).fill(0)]; return id === undefined ? d : [id, ...d]; };
  assert.deepEqual(step.parse(reply(0x00, 76)), { capacity: 76, charging: false });
  assert.deepEqual(step.parse(reply(0x80, 40, 6)), { capacity: 40, charging: true });
  assert.deepEqual(step.parse(reply(0xc0, 97, 6)), { capacity: 100, charging: false }, 'full shows 100');
  const off = [0x55, 0x01, 0x80, 0xff, 0xff, 0xff, 0x00, ...new Array(40).fill(0)];
  assert.equal(step.parse(off).offline, true);
  assert.equal(step.parse([0x55, 0x01, 0x81, 0x11, 0, 50, ...new Array(40).fill(0)]), null);
});

test('AULA MINI60 HE on its cable asks AA 10 30 on 0xFF68 and reads info[17]', () => {
  const mini = entry(0x0c45, 0x8032, 'KEYBOARD MINI 60 HE');
  assert.equal(mini.name, 'AULA MINI60 HE');
  assert.equal(entry(0x0c45, 0x8032, 'Some other keyboard'), null);
  assert.deepEqual(mini.steps[0].request.slice(0, 9), [0x00, 0xaa, 0x10, 0x30, 0, 0, 0, 0x01, 0]);
  const f = frame([0x55, 0x10, 0x30, 0, 0, 0, 0, 0]); f[25] = 64; f[26] = 1;
  assert.deepEqual(mini.steps[0].parse(f), { capacity: 64, charging: true });
  f[25] = 0;
  assert.equal(mini.steps[0].parse(f), null, 'a model without a battery shows nothing');
});

test('a step with reportIds tries the next id while Windows refuses the write, and remembers the one taken', async () => {
  const Module = require('node:module');
  const load = Module._load;
  const writes = [];
  const fakeSession = {
    acquire: async () => ({}), readQueued: async () => {},
    write: async (_p, _d, req) => { writes.push(req[0]); if (req[0] !== 3) throw new Error('Cannot write to hid device'); },
    read: async () => [0x03, 0x55, 0x01, 0x80, 0x20, 0x00, 55, 2, ...new Array(40).fill(0)],
  };
  Module._load = function (request, parent, isMain) {
    if (request === '../session' && /tabled|exchange/.test(parent.filename)) return fakeSession;
    return load.call(this, request, parent, isMain);
  };
  for (const m of ['tabled', 'exchange']) delete require.cache[require.resolve(`../src/main/hid/drivers/${m}`)];
  try {
    const tabled = require('../src/main/hid/drivers/tabled');
    const dev = { vendorId: 0x05ac, productId: 0x024f, product: '2.4G', channels: [{ usagePage: 0xc0, usage: 1, path: 'p1' }] };
    assert.deepEqual(await tabled.readBattery(dev), { charging: false, capacity: 55 });
    assert.deepEqual(writes, [0, 1, 2, 3]);
    writes.length = 0;
    await tabled.readBattery(dev);
    assert.deepEqual(writes, [3], 'the id Windows took is tried first');
  } finally {
    Module._load = load;
    for (const m of ['tabled', 'exchange']) delete require.cache[require.resolve(`../src/main/hid/drivers/${m}`)];
  }
});

test('VGN V98Pro V4 dongle 391d:2a04: BY Tech getBatteryStatus 87 on report 9 (#331)', () => {
  const vgn = entry(0x391d, 0x2a04);
  assert.equal(vgn.name, 'VGN V98Pro V4 (2.4G dongle)');
  const req = vgn.steps[0].request;
  assert.equal(req.length, 64);
  assert.deepEqual(req.slice(0, 7), [0x09, 0x87, 0, 0, 1, 0, 0]);
  assert.equal(req[63], 0x6e, '255 minus the sum, report id included');
  const reply = (lvl, flags) => [0x09, 0x87, 0x00, 0x00, 0x01, 0x00, 0x02, lvl, flags, ...new Array(55).fill(0)];
  assert.deepEqual(vgn.steps[0].parse(reply(46, 0x00)), { capacity: 46, charging: false });
  assert.deepEqual(vgn.steps[0].parse(reply(46, 0x10)), { capacity: 46, charging: true });
  assert.equal(vgn.steps[0].parse(req), null, 'the request itself (length 0) is not a reading');
  assert.equal(vgn.steps[0].parse([0x09, 0xfe, 0x02, 0x01, ...new Array(60).fill(0)]), null, 'the FE notice from the scan');
  const { detectDriver } = require('../src/main/hid/drivers');
  assert.equal(detectDriver({ vendorId: 0x391d, productId: 0x2a04, channels: [{ usagePage: 0xff60, usage: 0x61, path: 'v' }, { usagePage: 0xff02, usage: 2, path: 'w' }] }).id, 'tabled');
});

test('AK820 Pro: the level-0 answer on FF60 is kept, not overwritten by another interface-3 collection timing out', async () => {
  const Module = require('node:module');
  const load = Module._load;
  const fakeSession = {
    n: 0, acquire: async () => ({}), readQueued: async () => {}, write: async () => {},
    read: async (path) => (path === 'ff60' ? (fakeSession.n++ % 2 === 0 ? [0x20, 0x01, 0x00, 0x00, ...new Array(29).fill(0)] : [0x02, 0x00, 0x00, 0x00, ...new Array(29).fill(0)]) : []),
  };
  Module._load = function (request, parent, isMain) {
    if (request === '../session' && /tabled|exchange/.test(parent.filename)) return fakeSession;
    return load.call(this, request, parent, isMain);
  };
  for (const m of ['tabled', 'exchange']) delete require.cache[require.resolve(`../src/main/hid/drivers/${m}`)];
  try {
    const tabled = require('../src/main/hid/drivers/tabled');
    const dev = { vendorId: 0x0c45, productId: 0xfdfd, channels: [
      { usagePage: 0xff60, usage: 0x61, interface: 3, path: 'ff60' }, { usagePage: 0xff59, usage: 0x61, interface: 3, path: 'other' }] };
    await assert.rejects(tabled.readBattery(dev), /no battery level over its 2\.4 GHz dongle/);
  } finally {
    Module._load = load;
    for (const m of ['tabled', 'exchange']) delete require.cache[require.resolve(`../src/main/hid/drivers/${m}`)];
  }
});
