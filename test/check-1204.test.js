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
