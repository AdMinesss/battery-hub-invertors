const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');
const { detectDriver } = require('../src/main/hid/drivers');
const hex = (s) => s.split(' ').map((x) => parseInt(x, 16));

test('BY Tech 8K receiver 372e:106c: AULA HUB packets, the 0x87 query and the FE 05 notice (#273)', () => {
  const b = require('../src/main/hid/drivers/bytech-8k');
  const dev = { vendorId: 0x372e, productId: 0x106c, product: '8K Wireless Receiver', channels: [{ usagePage: 0xff60, usage: 0x61, path: 'a' }, { usagePage: 0xff02, usage: 0x02, path: 'b' }] };
  assert.equal(detectDriver(dev).id, 'bytech-8k');
  const owner = hex('09 66 85 01 0e fe 05 27 00 00 00 00 00 00 00 00 00 00 00 24');
  assert.deepEqual(b.parseFrame(owner), { capacity: 39, charging: false });
  assert.deepEqual(b.parseFrame(hex('09 66 85 01 0e fe 05 61 10 00 00 00 00 00 00 00 00 00 00 6e')), { capacity: 97, charging: true });
  const bad = owner.slice(); bad[19] = 0x25;
  assert.equal(b.parseFrame(bad), null);
  assert.deepEqual(b.ackFor(owner).slice(0, 6), hex('09 66 85 01 00 ec'));
  const request = b.batteryRequest(1);
  assert.equal(request.length, 5);
  assert.deepEqual(request[0], hex('09 66 05 01 8e 09 87 00 00 01 00 00 00 00 00 00 00 00 00 8b'));
  assert.deepEqual(request[4], hex('09 66 85 05 88 00 00 00 00 00 00 00 6e e6 00 00 00 00 00 00'));
  // An answer to 0x87 in its first packet: 87 00 00 01 00 <length> <level> <flags>.
  const body = [0x66, 0x05, 0x01, 0x0e, 0x87, 0x00, 0x00, 0x01, 0x00, 0x02, 0x50, 0x10, 0, 0, 0, 0, 0, 0];
  const answer = [0x09, ...body, body.reduce((a, c) => a + c, 0) & 0xff];
  assert.deepEqual(b.parseFrame(answer), { capacity: 80, charging: true });
});

test('Logitech G733: G HUB curve per model (#402)', () => {
  const level = (pid, mv) => table.find({ vendorId: 0x046d, productId: pid, channels: [] }).steps[0].parse([0x11, 0xff, 0x08, 0x0a, mv >> 8, mv & 255, 1]);
  assert.equal(level(0x0afe, 3820).capacity, 83);
  assert.equal(level(0x0afe, 3802).capacity, 73);
  assert.equal(level(0x0afe, 3870).capacity, 100);
  assert.equal(level(0x0ab5, 3820).capacity, 50);
  assert.equal(level(0x0b1f, 3820).capacity, 55);
  assert.equal(level(0x0afe, 3400).offline, true);
  assert.equal(level(0x0a5c, 3820).capacity, 54); // the G633 keeps its curve
});

test('a receiver that gives no battery level is an expected answer, not a failed read (#447)', () => {
  const { isExpectedFailure } = require('../src/main/diagnostics');
  assert.equal(isExpectedFailure('mouse gives no battery level over this receiver', false), true);
});

test('Ninjutso receivers: report 6 on 0xFF01, 0xFF00 or 0xFF02, online check first (#379)', () => {
  const { channelsFor } = require('../src/main/hid/drivers/tabled');
  const channels = [[0xff01, 1], [0x0001, 6], [0xff02, 1], [0x0001, 2], [0x000c, 1], [0x0001, 0x80], [0xff00, 1]]
    .map(([usagePage, usage], i) => ({ path: `p${i}`, usagePage, usage }));
  const dev = { vendorId: 0x093a, productId: 0xeb02, product: 'Sora V3', channels };
  const entry = table.find(dev);
  assert.deepEqual(channelsFor(dev, entry).map((c) => c.usagePage), [0xff01, 0xff00, 0xff02]);
  assert.equal(entry.steps[0].request[1], 0x13);
  assert.deepEqual(entry.steps[2].parse([0x06, 0x11, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0]), { charging: true });
  assert.equal(table.find({ ...dev, productId: 0xe010 }).steps[0].request[1], 0x12); // the cable: no online check
});

test('Razer: an answer to another command is asked again, the way Synapse does (#411)', async () => {
  const Module = require('node:module');
  const load = Module._load;
  const replies = [];
  const make = (status, cls, cmd, level) => { const r = new Array(90).fill(0); r[0] = status; r[6] = cls; r[7] = cmd; r[9] = level; return [0, ...r]; };
  let sends = 0;
  const fake = {
    acquire: async (p) => p,
    sendFeatureReport: async () => { sends++; },
    getFeatureReport: async () => replies.shift() || make(0x02, 0x0f, 0x03, 0),
  };
  Module._load = function (request, parent, isMain) {
    if (request === '../session' && /razer\.js$/.test(parent.filename)) return fake;
    return load.call(this, request, parent, isMain);
  };
  delete require.cache[require.resolve('../src/main/hid/drivers/razer')];
  try {
    const razer = require('../src/main/hid/drivers/razer');
    replies.push(make(0x02, 0x0f, 0x03, 0), make(0x03, 0x07, 0x80, 0), make(0x02, 0x07, 0x80, 0xff));
    assert.equal((await razer.ask('p', 'p', 0xff, 0x80))[1], 0xff);
    assert.equal(sends, 3);
    await assert.rejects(razer.ask('p', 'p', 0xff, 0x80), /another app is using the device/);
    replies.push(make(0x08, 0x07, 0x80, 0));
    await assert.rejects(razer.ask('p', 'p', 0xff, 0x80), /status 08, another app \(Razer Synapse\) has control/);
  } finally {
    Module._load = load;
    delete require.cache[require.resolve('../src/main/hid/drivers/razer')];
  }
});

test('Razer devices with no product name get their name from the Razer list (#336 #259)', () => {
  const { fallbackName } = require('../src/main/hid/catalog');
  assert.equal(fallbackName({ vendorId: 0x1532, productId: 0x00a4 }), 'Razer Mouse Dock Pro');
  assert.equal(fallbackName({ vendorId: 0x1234, productId: 0x00a4 }), 'Unknown device');
});

test('BASIKE / RK receiver 258a:0150 is read by compx (#89); KRUX Drox AA frames (#332)', () => {
  assert.equal(detectDriver({ vendorId: 0x258a, productId: 0x0150, product: 'Gaming KB', channels: [{ usagePage: 0xff02, usage: 0x02, path: 'a' }] }).id, 'compx');
  const krux = table.find({ vendorId: 0x3299, productId: 0x2736, channels: [] });
  const [start, power, stop] = krux.steps;
  assert.deepEqual(power.request.slice(0, 6), [0x00, 0xaa, 0x30, 0x00, 0x00, 0x18]);
  const reply = (cmd, status, level) => [0xaa, cmd, 0, 0, 0x18, 0, 0, status, level, 0];
  assert.deepEqual(start.parse(reply(0x10, 0x55, 0)), {});
  assert.deepEqual(power.parse(reply(0x30, 0x55, 78)), { capacity: 78 });
  assert.equal(power.parse(reply(0x30, 0x0f, 78)), null);
  assert.equal(stop.noReply, true);
});

test('Misiom Alpha Pro through Misiom\'s driver is a Windows route and not confirmed yet (#421)', () => {
  assert.equal(require('../src/main/system-batteries').isSystemId('audio:39a5:3ff1'), true);
  assert.equal(require('../src/main/hid/unconfirmed').isUnconfirmed('audio:39a5:3ff1'), true);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/main/batteries/SystemBatteries.cs'), 'utf8');
  assert.match(src, /MISIOM_IOCTL = 0x002214D3/);
});
