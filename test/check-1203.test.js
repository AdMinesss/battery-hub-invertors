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
