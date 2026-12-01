const test = require('node:test');
const assert = require('node:assert');
const table = require('../src/main/hid/drivers/table');
const { pad } = require('../src/main/hid/drivers/exchange');
const controllers = require('../src/main/hid/drivers/controllers');

// Second check of devices against the makers' own software (2026-12-01).
const entry = (vendorId, productId, product) => table.find({ vendorId, productId, product });
const frame = (bytes) => pad(bytes, 64);

test('Arctis Nova Pro Wireless: only a 06 B0 reply on the 0xFFC0 collection counts', () => {
  const nova = entry(0x1038, 0x12e0);
  assert.ok(nova.channel.every((c) => c.usagePage === 0xffc0), 'never the report-7 collection');
  const step = nova.steps[0];
  const reply = (level, state) => { const f = frame([0x06, 0xb0]); f[6] = level; f[15] = state; return f; };
  assert.deepEqual(step.parse(reply(4, 0x08)), { capacity: 50, charging: false });
  assert.equal(step.parse(reply(8, 0x02)).charging, true);
  assert.equal(step.parse(reply(4, 0x01)).offline, true);
  assert.equal(step.parse(reply(9, 0x08)), null);
  const other = reply(4, 0x08); other[0] = 0x07; other[1] = 0x25;
  assert.equal(step.parse(other), null, 'a pushed 07 25 frame is not the answer');
});

test('HECATE G5 Max: byte 5 may be 00 or 01', () => {
  const step = entry(0x35bb, 0xa00b).steps[0];
  assert.deepEqual(step.parse(frame([0xd0, 0x35, 0xbb, 0x0a, 0x00, 0x01, 64, 0])), { capacity: 64, charging: false });
  assert.deepEqual(step.parse(frame([0xd0, 0x35, 0xbb, 0x0a, 0x00, 0x00, 64, 1])), { capacity: 64, charging: true });
  assert.equal(step.parse(frame([0xd0, 0x35, 0xbb, 0x0a, 0x00, 0x02, 64, 0])), null);
  assert.equal(step.parse(frame([0xd0, 0x35, 0xbb, 0x01, 0x00, 0x01, 64, 0])), null, 'the echo of the request');
});

test('Keychron Ultra-Link 8K: the pushed b6 e2 status counts too (#164: 85 %)', () => {
  const step = entry(0x362d, 0xd028).steps[0];
  assert.deepEqual(step.parse(frame([0xb6, 0xe2, 0x01, 0x01, 0x00, 0x55, 0x00, 0x02, 0x05])), { capacity: 85, charging: false });
  assert.equal(step.parse(frame([0xb6, 0xe2, 0x01, 0x01, 0x01, 0x40])).charging, true);
  assert.equal(step.parse(frame([0xb6, 0xe2, 0x01, 0x00, 0x00, 0x55])), null, 'not linked');
  const b4 = frame([0xb4, 0x06]); b4[20] = 0x80 | 70;
  assert.deepEqual(step.parse(b4), { capacity: 70, charging: true });
});

test('Keychron Nape Pro: the receiver slot holds the pid little-endian (0440), charging only on 1', () => {
  const nape = entry(0x3434, 0xd027);
  const linked = frame([0xb2, 0, 0x34, 0x34, 0x40, 0x04, 0x01]);
  assert.deepEqual(nape.steps[0].parse(linked, 0xd027), {});
  assert.equal(nape.steps[0].parse(frame([0xb2, 0, 0x34, 0x34, 0x40, 0x04, 0x00]), 0xd027), null, 'slot not connected');
  assert.deepEqual(nape.steps[1].parse(frame([0xa7, 0x31, 66, 1])), { capacity: 66, charging: true });
  assert.equal(nape.steps[1].parse(frame([0xa7, 0x31, 66, 2])).charging, false);
});

test('AULA fefe: AULA’s own GET_DEVICE_INFO is the fallback when 20 01 gets no answer', () => {
  const aula = entry(0x0c45, 0xfefe, 'USB Receiver');
  assert.equal(aula.name, 'AULA, EWEADN keyboards (SONiX 2.4G receiver)');
  const fb = aula.fallbackSteps[0];
  assert.deepEqual(fb.request.slice(0, 5), [0x00, 0xaa, 0x10, 0x18, 0x00]);
  const reply = frame([0x55, 0x10, 0x18, 0x00, 0x00]); reply[25] = 77; reply[26] = 0;
  assert.deepEqual(fb.parse(reply), { capacity: 77, charging: false });
  assert.deepEqual(fb.parse([0x00, ...reply]), { capacity: 77, charging: false }, 'with the zero report id kept');
  const second = frame([0x55, 0x10, 0x18, 0x18, 0x00]); second[25] = 77;
  assert.equal(fb.parse(second), null, 'the second packet holds no level');
});

test('8BitDo Ultimate 2C (310a) is read from its gamepad report only', () => {
  const ch = (usagePage, usage) => ({ usagePage, usage, path: `${usagePage}:${usage}` });
  const twoC = { vendorId: 0x2dc8, productId: 0x310a, channels: [ch(0xff7a, 1)] };
  assert.equal(controllers.matches(twoC), false, 'no gamepad collection, nothing to read');
  assert.equal(controllers.matches({ ...twoC, channels: [ch(0xff7a, 1), ch(1, 5)] }), true);
  assert.equal(controllers.matches({ vendorId: 0x2dc8, productId: 0x310b, channels: [ch(0xff7a, 1)] }), true);
});
