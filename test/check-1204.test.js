// Issue check of 2026-12-04.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const { detectDriver } = require('../src/main/hid/drivers');

// turtle-beach.js with a fake mouse: answers each feature request like the Burst II Air.
async function withBurst(battery, fn, { failChunk = false } = {}) {
  const load = Module._load;
  const sent = [];
  let last = null;
  const fake = {
    acquire: async (path) => path,
    sendFeatureReport: async (path, dev, bytes) => { sent.push(bytes); last = bytes; },
    getFeatureReport: async () => {
      const command = last[2];
      const payload = last.slice(6, 6 + last[3]);
      let body = [];
      if (command === 0x82 && payload[0] === 0x40) body = [...payload.slice(0, 9), 0x00, 57];
      else if (command === 0x82 && payload[0] === 0x81) body = failChunk ? [0xc0, 0x02] : [0x81, ...battery];
      return [0x03, command, 0x00, body.length, 0x00, ...body, ...new Array(64).fill(0)].slice(0, 64);
    },
  };
  Module._load = function (request, parent, isMain) {
    if (request === '../session' && /turtle-beach\.js$/.test(parent.filename)) return fake;
    return load.call(this, request, parent, isMain);
  };
  delete require.cache[require.resolve('../src/main/hid/drivers/turtle-beach')];
  try {
    await fn(require('../src/main/hid/drivers/turtle-beach'), sent);
  } finally {
    Module._load = load;
    delete require.cache[require.resolve('../src/main/hid/drivers/turtle-beach')];
  }
}

const burst = (productId) => ({ vendorId: 0x10f5, productId, channels: [
  { path: 'cfg', usagePage: 0xff00, usage: 0x01 }, { path: 'x', usagePage: 0xff02, usage: 0x01 }, { path: 'm', usagePage: 1, usage: 2 }] });

test('Turtle Beach Burst II Air receiver (#366): 80, block 0 read, 81; level at block byte 5', async () => {
  assert.equal(detectDriver(burst(0x5004)).id, 'turtle-beach');
  await withBurst([0, 0, 0, 0, 0, 11, 0, 0, 0, 0], async (tb, sent) => {
    assert.deepEqual(await tb.readBattery(burst(0x5004)), { capacity: 11, charging: false });
    assert.deepEqual(sent.map((p) => p[2]), [0x80, 0x82, 0x82, 0x81]);
    assert.ok(sent.every((p) => p.length === 64 && p[0] === 3 && p[5] === 1));
    const header = sent[1];
    assert.deepEqual(header.slice(0, 16), [0x03, 0xd7, 0x82, 0x0a, 0x00, 0x01, 0x40, 0, 0, 0, 0, 0, 0, 0x0a, 0, 0]);
  });
});

test('Burst II Air: the cable skips 80/81 and asks with target 0; charging is any nonzero byte 7', async () => {
  await withBurst([0, 0, 0, 0, 0, 51, 0, 1, 0, 0], async (tb, sent) => {
    assert.deepEqual(await tb.readBattery(burst(0x5002)), { capacity: 51, charging: true });
    assert.deepEqual(sent.map((p) => p[2]), [0x82, 0x82]);
    assert.ok(sent.every((p) => p[5] === 0));
  });
});

test('Burst II Air: a busy answer is "not answering", and 81 is still sent', async () => {
  await withBurst([], async (tb, sent) => {
    await assert.rejects(tb.readBattery(burst(0x5004)), /^Error: mouse is not answering$/);
    assert.equal(sent[sent.length - 1][2], 0x81);
  }, { failChunk: true });
});

test('G-Wolves VUK 33e4:3917 (#375): feature report 0, 00 02 8F 01, reply A1 02 8F .. charging level', () => {
  const { find } = require('../src/main/hid/drivers/table');
  const dev = { vendorId: 0x33e4, productId: 0x3917, channels: [
    { path: 'a', usagePage: 0xffff, usage: 1 }, { path: 'b', usagePage: 0xffa0, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'G-Wolves VUK');
  assert.equal(detectDriver(dev).id, 'tabled');
  const s = e.steps[0];
  assert.equal(s.request.length, 65);
  assert.deepEqual(s.request.slice(0, 5), [0x00, 0x00, 0x02, 0x8f, 0x01]);
  assert.deepEqual(s.parse([0x00, 0xa1, 0x02, 0x8f, 0x00, 0x00, 0x4b, ...new Array(58).fill(0)]), { capacity: 75, charging: false });
  assert.deepEqual(s.parse([0xa1, 0x02, 0x8f, 0x00, 0x01, 0x40, 0]), { capacity: 64, charging: true });
  assert.equal(s.parse([0x00, 0x00, 0x02, 0x8f, 0x01, 0, 0]), null, 'our own request echoed back');
  const cable = find({ ...dev, productId: 0x3908 });
  assert.equal(cable.wired, true);
  assert.equal(cable.steps[0].request[4], 0x00);
});

test('Weikav NUT75 on 0c45:fef9 (#364): AJAZZ GET_DEVICE_INFO on FF60, level byte 25', () => {
  const { find } = require('../src/main/hid/drivers/table');
  const dev = { vendorId: 0x0c45, productId: 0xfef9, channels: [
    { path: 'a', usagePage: 0xff70, usage: 0x71 }, { path: 'b', usagePage: 0xff60, usage: 0x61 }] };
  const e = find(dev);
  assert.match(e.name, /NUT75/);
  assert.deepEqual(require('../src/main/hid/drivers/tabled').channelsFor(dev, e).map((c) => c.path), ['b']);
  const reply = new Array(33).fill(0); reply[0] = 0x55; reply[1] = 0x10; reply[25] = 62; reply[26] = 1;
  assert.deepEqual(e.steps[0].parse(reply), { capacity: 62, charging: true });
  assert.equal(find({ ...dev, productId: 0xfefc }).steps, e.steps, 'one protocol for both receivers');
});

test('NuPhy Node 75 / Node 100 on their cables (#291) are read like the WH80', () => {
  const { find } = require('../src/main/hid/drivers/table');
  for (const pid of [0x1036, 0x1037, 0x1030]) {
    assert.equal(find({ vendorId: 0x19f5, productId: pid, channels: [{ path: 'a', usagePage: 1, usage: null }] }).name, 'NuPhy keyboards (NuPhy IO)');
  }
});
