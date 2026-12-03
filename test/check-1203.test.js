// Issue check of 2026-12-03.
const test = require('node:test');
const assert = require('node:assert');

// akko.js with exchange() replaced: `answer(request)` returns a frame or throws.
async function withAkko(answer, fn) {
  const exchange = require('../src/main/hid/drivers/exchange');
  const original = exchange.exchange;
  const sent = [];
  exchange.exchange = async (channel, request, accept) => {
    sent.push(request);
    const frame = answer(request);
    const reading = accept(frame);
    if (reading == null) throw new Error('timeout waiting for battery response');
    return reading;
  };
  delete require.cache[require.resolve('../src/main/hid/drivers/akko')];
  try {
    await fn(require('../src/main/hid/drivers/akko'), sent);
  } finally {
    exchange.exchange = original;
    delete require.cache[require.resolve('../src/main/hid/drivers/akko')];
  }
}

const rainy = { vendorId: 0x320f, productId: 0x5088, product: 'Wireless Gaming Keyboard', channels: [{ path: 'k', usagePage: 0xff1c, usage: 0x92 }] };
const telinkMouse = { vendorId: 0x320f, productId: 0x226f, product: 'Telink 2.4G Wireless Receiver', channels: [{ path: 'm', usagePage: 0xff1c, usage: 0x92 }] };
const silent = () => { throw new Error('timeout waiting for battery response'); };

test('Rainy75 (#65, #363): an idle keyboard is "keyboard is not answering", asked once per read', async () => {
  await withAkko(silent, async (akko, sent) => {
    await assert.rejects(akko.readBattery(rainy), /^Error: keyboard is not answering$/);
    assert.equal(sent.length, 1, 'only the plain request: fewer writes to a dongle carrying the typing');
    assert.deepEqual(sent[0].slice(0, 5), [0x04, 0x00, 0x00, 0x1a, 0x06]);
  });
});

test('Rainy75: the frame an owner captured while typing is read (65 %)', async () => {
  const frame = [0x04, 0x00, 0x00, 0x1a, 0x06, 0x00, 0x00, 0x00, 0x41, 0x00];
  await withAkko(() => frame, async (akko) => {
    assert.deepEqual(await akko.readBattery(rainy), { capacity: 65, charging: false });
  });
});

test('Telink mice on the same collection still try the summed request and say "mouse"', async () => {
  await withAkko(silent, async (akko, sent) => {
    await assert.rejects(akko.readBattery(telinkMouse), /^Error: mouse is not answering$/);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].slice(0, 5), [0x04, 0x20, 0x00, 0x1a, 0x06]);
  });
  const off = [0x04, 0x00, 0x00, 0x1a, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00];
  await withAkko(() => off, async (akko) => {
    await assert.rejects(akko.readBattery(rainy), /^Error: keyboard is off$/);
  });
});

const { find } = require('../src/main/hid/drivers/table');
const { detectDriver } = require('../src/main/hid/drivers');

test('ASUS ROG Strix Impact II Wireless (#343): 12 07, level in quarters as G-Helper reads it', () => {
  const dev = { vendorId: 0x0b05, productId: 0x1949, channels: [{ path: 'a', usagePage: 0xff01, usage: 1, interface: 0 }] };
  const e = find(dev);
  assert.equal(e.name, 'ASUS ROG Strix Impact II Wireless');
  assert.deepEqual(e.steps[0].request.slice(0, 3), [0x00, 0x12, 0x07]);
  const reply = (level, charging) => [0x12, 0x07, 0, 0, level, 0, 0, 0, 0, charging, 0, 0];
  assert.deepEqual(e.steps[0].parse(reply(4, 0)), { capacity: 100, charging: false });
  assert.deepEqual(e.steps[0].parse(reply(1, 1)), { capacity: 25, charging: true });
  assert.equal(e.steps[0].parse(reply(60, 0)), null, 'not a quarter count');
  assert.deepEqual(e.steps[0].parse([0xff, 0xaa, 0, 0]), { offline: true });
  assert.equal(detectDriver(dev).id, 'tabled');
});

test('HyperX Cloud II Wireless (HP) 03f0:018b (#87): matched on FF90/0303 off interface 0, 20-byte 06 FF BB 02', () => {
  const dev = { vendorId: 0x03f0, productId: 0x018b, channels: [
    { path: 'a', usagePage: 0xff90, usage: 0x0303, interface: 3 }, { path: 'b', usagePage: 0xffc0, usage: 1, interface: 3 }] };
  const e = find(dev);
  assert.equal(e.name, 'HyperX Cloud II Wireless (HP)');
  assert.equal(e.steps[0].request.length, 20);
  assert.deepEqual(e.steps[0].request.slice(0, 4), [0x06, 0xff, 0xbb, 0x02]);
  const level = [0x06, 0xff, 0xbb, 0x02, 0, 0, 0, 91, ...new Array(12).fill(0)];
  assert.deepEqual(e.steps[0].parse(level), { capacity: 91 });
  assert.equal(e.steps[0].parse([0x06, 0xff, 0xbb, 0x20, 0x00, 0x01, 0, 0, 0, 0]), null, 'the mute message from the scan');
  assert.equal(find({ ...dev, productId: 0x0696, channels: [{ path: 'a', usagePage: 0xff90, usage: 0x0303, interface: 0 }] }).name, 'HyperX Cloud II Wireless');
});

// razer.js with a fake session. `answers[path]` is a list of statuses (or 'nosend') given in turn.
async function withRazer(answers, fn) {
  const Module = require('node:module');
  const load = Module._load;
  const asked = [];
  const reply = (status, level) => {
    const r = new Array(90).fill(0);
    r[0] = status; r[6] = 0x07; r[7] = 0x80; r[9] = level;
    return [0x00, ...r];
  };
  const fake = {
    acquire: async (path) => path,
    sendFeatureReport: async (path) => {
      asked.push(path);
      if (answers[path][0] === 'nosend') throw new Error('could not send feature report to device');
    },
    getFeatureReport: async (path) => {
      const list = answers[path];
      const status = list.length > 1 ? list.shift() : list[0];
      return reply(status, 0xff);
    },
  };
  Module._load = function (request, parent, isMain) {
    if (request === '../session' && /razer\.js$/.test(parent.filename)) return fake;
    return load.call(this, request, parent, isMain);
  };
  delete require.cache[require.resolve('../src/main/hid/drivers/razer')];
  try {
    await fn(require('../src/main/hid/drivers/razer'), asked);
  } finally {
    Module._load = load;
    delete require.cache[require.resolve('../src/main/hid/drivers/razer')];
  }
}

const viper = (id) => ({ id, vendorId: 0x1532, productId: 0x00e6, channels: [
  { path: 'kbd', usagePage: 0x01, usage: 0x06, interface: 0 },
  { path: 'mouse', usagePage: 0x01, usage: 0x02, interface: 0 },
] });

test('Razer: a "not handled yet" (0x00) reply is waited out; the mouse collection is asked first', async () => {
  await withRazer({ kbd: ['nosend'], mouse: [0x00, 0x00, 0x02] }, async (razer, asked) => {
    const reading = await razer.readBattery(viper('a'));
    assert.equal(reading.capacity, 100);
    assert.equal(asked[0], 'mouse');
  });
});

test('Razer: the error of the channel that answered wins over one that took no feature report (#340 #359 #361)', async () => {
  const dev = { ...viper('b'), channels: [
    { path: 'mouse', usagePage: 0x01, usage: 0x02, interface: 0 },
    { path: 'kbd', usagePage: 0x01, usage: 0x06, interface: 1 },
  ] };
  await withRazer({ mouse: [0x05], kbd: ['nosend'] }, async (razer) => {
    await assert.rejects(razer.readBattery(dev), /^Error: device did not accept the request$/);
  });
});

test('Razer Mouse Dock Pro 1532:00a4 (#336) is read with transaction id 0x1F', () => {
  const devices = require('../src/main/hid/drivers/razer-devices');
  assert.deepEqual(devices.find(([pid]) => pid === 0x00a4), [0x00a4, 0x1f, 'mouse dock pro']);
});
