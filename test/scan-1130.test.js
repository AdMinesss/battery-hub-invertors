const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');
const beken = require('../src/main/hid/drivers/beken');
const controllers = require('../src/main/hid/drivers/controllers');
const { detectDriver } = require('../src/main/hid/drivers');

const entry = (v, p) => table.find({ vendorId: v, productId: p });

test('Xenta R1 receiver 1d57:fa61 is read, with the R1 level in tens (#304)', () => {
  const rx = { vendorId: 0x1d57, productId: 0xfa61, channels: [{ usagePage: 0x0a, usage: 0, path: 'p' }] };
  assert.equal(detectDriver(rx).id, 'beken');
  assert.deepEqual(beken.parseFrame([0x03, 0x10, 0x40, 0x03, 0x0a], 0xfa61), { capacity: 100, charging: true });
  assert.deepEqual(beken.parseFrame([0x03, 0x10, 0x40, 0x01, 0x06], 0xfa61), { capacity: 60, charging: false });
});

test('MCHOSE K87 V3: QHW request and reply (#305)', () => {
  const e = entry(0x3837, 0x1015);
  const r = e.steps[0].request();
  assert.deepEqual(r.slice(0, 7), [0x4d, 1, 3, 0, 4, 9, 0]);
  assert.equal(r[8], r.slice(2, 8).reduce((x, b) => x ^ b, 0));
  const reply = [0x4d, 1, 3, 2, 4, 9, 0, r[7], 0, 57, ...Array(54).fill(0)];
  assert.deepEqual(e.steps[0].parse(reply), { capacity: 57, charging: false });
  reply[8] = 1;
  assert.deepEqual(e.steps[0].parse(reply), { capacity: 57, charging: true });
  assert.equal(e.steps[0].parse(r), null); // the request read back
});

test('HECATE G5 Max: receiver, dock base and cable replies (#310)', () => {
  const rx = entry(0x35bb, 0xa00b);
  const dock = entry(0x35bb, 0xa228);
  assert.deepEqual(rx.steps[0].request, [0xd0, 0x35, 0xbb, 0x01, 0x00]);
  assert.deepEqual(rx.steps[0].parse([0xd0, 0x35, 0xbb, 0x0a, 0, 1, 73, 0]), { capacity: 73, charging: false });
  assert.deepEqual(dock.steps[0].parse([0xd0, 0x35, 0xbb, 0x0a, 0, 1, 73, 1]), { capacity: 73, charging: true });
  assert.equal(rx.steps[0].parse([0xd0, 0x35, 0xbb, 0x01, 0, 0, 0, 0]), null);
  assert.equal(rx.steps[0].parse([0x4a, 0x4c, 0, 0, 0, 0, 0, 0]), null);
  const cable = entry(0x35bb, 0xa211);
  assert.deepEqual(cable.steps[0].parse([0xe0, 0x35, 0xbb, 0x07, 0, 1, 40, 1]), { capacity: 40, charging: true });
  for (const id of [0xa229, 0xa23e]) assert.equal(entry(0x35bb, id), cable);
  assert.equal(entry(0x35bb, 0xa23f).steps[0].request[0], 0xd0);
});

test('AJAZZ AK820 Pro dongle 0c45:fdfd: 20 01 with its checksum, as the same maker\u2019s drivers send it (#307, #314)', () => {
  const e = entry(0x0c45, 0xfdfd);
  assert.equal(e.name, 'AJAZZ AK820 Pro (2.4G dongle)');
  assert.equal(e.steps[0].request.length, 33);
  assert.deepEqual(e.steps[0].request.slice(0, 3), [0x00, 0x20, 0x01]);
  assert.equal(e.steps[0].request[32], 0x21, 'the sum of the bytes at byte 32');
  assert.deepEqual(e.channel, [{ interface: 3, usagePage: 0xff60 }, { interface: 3 }]);
  assert.deepEqual(e.steps[0].parse([0x20, 0x01, 0x00, 55]), { capacity: 55 });
  assert.equal(e.steps[0].parse([0x20, 0x00, 0x05, 55]), null, 'the answer must start 20 01 00');
  assert.deepEqual(e.steps[0].parse([0x20, 0x01, 0x00, 180]), { capacity: 100 });
  assert.deepEqual(e.steps[0].parse([0x20, 0x01, 0x00, 0]), { _noLevel: true }, 'level 0, also to AJAZZ’s app: the bars are asked next');
  assert.equal(e.steps[1].request({ capacity: 55 }), null, 'not asked when 20 01 had a level');
  const hs = e.steps[1].request({ _noLevel: true });
  assert.equal(hs.length, 33); assert.deepEqual([hs[1], hs[32]], [0x02, 0x02]);
  const reply = [0x02, 0x00, 0x00, 0x40, 0x30, 0x00, 0x00, 0x45, 0x0c, 0x09, 0x80, 0x14, 0x01, 0xff, 0xff, ...new Array(17).fill(0)];
  assert.deepEqual(e.steps[1].parse(reply), { capacity: 100 }, '4 bars, as captured in #774');
  reply[3] = 0x10; assert.deepEqual(e.steps[1].parse(reply), { capacity: 25 });
  reply[3] = 0x45; assert.throws(() => e.steps[1].parse(reply), /no battery level over its 2.4 GHz dongle/);
  assert.equal(e.steps[0].parse([0, 0, 0, 0]), null); // the dongle's zero answers
  assert.equal(entry(0x0c45, 0xfefe).steps[0].request.at(-1), 33, 'the AULA receiver keeps its checksum');
});

test('8BitDo: the Ultimate 2C is not read (#309); 310b asks what is behind it first', () => {
  const pad = { vendorId: 0x2dc8, productId: 0x310a, channels: [{ usagePage: 1, usage: 5, path: 'a' }, { usagePage: 0xff7a, usage: 1, path: 'b' }] };
  assert.notEqual((detectDriver(pad) || {}).id, 'controllers', '8BitDo\u2019s own code reads no battery from a 2C');
  const type = (lo, hi) => { const f = new Array(24).fill(0); f[0] = 0x02; f[1] = 0x04; f[5] = 0x01; f[22] = lo; f[23] = hi; return f; };
  assert.deepEqual(controllers.parseDeviceType(type(0x13, 0x60)), { type: 0x6013 });
  assert.deepEqual(controllers.parseDeviceType(type(0x09, 0x60)), { type: 0x6009 });
  const reply = [0x02, 0x04, 0x04, 0x00, 0x21, 0x01, ...Array(12).fill(0), 0x80 | 64, ...Array(5).fill(0)];
  assert.equal(controllers.parseDeviceType(reply), null, 'the battery reply is not a type reply');
  assert.deepEqual(controllers.parseUltimate2(reply), { capacity: 64, charging: true });
  assert.equal(controllers.parseUltimate2([0x81, 0x04, 0x21, 0x01, 0, 0, 0x06]), null);
  const xinput = { vendorId: 0x2dc8, productId: 0x310b, channels: [{ usagePage: 0xff7a, usage: 1, path: 'b' }] };
  assert.equal(detectDriver(xinput).id, 'controllers');
});

test('AK820 MAX dongle 0c45:fefc: asked exactly as AJAZZ\'s own driver asks (GET_DEVICE_INFO in two packets)', () => {
  const e = entry(0x0c45, 0xfefc);
  assert.deepEqual(e.steps[0].request, [0x00, 0xaa, 0x10, 0x18, 0, 0, 0, 0, 0]);
  assert.deepEqual(e.steps[1].request, [0x00, 0xaa, 0x10, 0x18, 24, 0, 0, 1, 0]);
  const reply = (addr, info) => [0x55, 0x10, 0x18, addr, 0, 0, 0, 0, ...info];
  const info = new Array(24).fill(0);
  info[17] = 80; info[18] = 1;
  assert.deepEqual(e.steps[0].parse(reply(0, info)), { capacity: 80, charging: true });
  info[18] = 0;
  assert.deepEqual(e.steps[0].parse(reply(0, info)), { capacity: 80, charging: false });
  assert.equal(e.steps[0].parse([0x55, 0xfc, 0x04, 0, 0, 0, 0, 0, ...new Array(24).fill(0)]), null); // the disconnect notice
  assert.deepEqual(e.steps[1].parse(reply(24, new Array(24).fill(0))), {});
});
