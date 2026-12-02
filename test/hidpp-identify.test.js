// HID++ 0x0003 Device Information as the proof that a cable and a Lightspeed slot are one unit.
// The replies are what the G913 TKL sent on 2026-11-28, on its cable (c343, index 0xff) and
// through the c547 receiver (slot 1): the same except for the device index byte. Its unit ID is
// replaced here with a made-up one (12345678).
const test = require('node:test');
const assert = require('node:assert');
const { pad } = require('../src/main/hid/drivers/exchange');

const G913 = 'logi:b35f408ec343:12345678';
const G913_INFO = [0x05, 0x12, 0x34, 0x56, 0x78, 0x00, 0x0e, 0xb3, 0x5f, 0x40, 0x8e, 0xc3, 0x43, 0x04, 0x00, 0x00];
const LONG = [{ path: 'k', usagePage: 0xff00, usage: 0x02 }];
const cable = { product: 'G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard', vendorId: 0x046d, productId: 0xc343, channels: LONG };
const child = { product: 'G913 TKL', vendorId: 0x046d, productId: 0xc547, channels: LONG, receiver: { slot: 1, wpid: 0x408e, kind: 1 } };
// A Unifying receiver holds several devices and isn't split per device: its card is never asked.
const receiverCard = { product: 'USB Receiver', vendorId: 0x046d, productId: 0xc52b, channels: LONG };
// The single-device Lightspeed receiver of issue #243 (G903): its card is the one mouse on it.
const singleReceiver = { product: 'USB Receiver', vendorId: 0x046d, productId: 0xc539, channels: LONG };

// A keyboard with 0x0003 at feature index 2 that answers getDeviceInfo with `info`.
function keyboard(calls, { info = G913_INFO, featureIndex = 0x02, silent = false } = {}) {
  return async (channel, request, accept) => {
    const [, device, index, fnSw] = request;
    calls.push({ device, index });
    if (silent) throw new Error('timeout waiting for battery response');
    if (index === 0) {
      const feature = (request[4] << 8) | request[5];
      return accept(pad([0x11, device, 0x00, fnSw, feature === 0x0003 ? featureIndex : 0], 20));
    }
    if (index === featureIndex && fnSw >> 4 === 0) return accept(pad([0x11, device, index, fnSw, ...info], 20));
    throw new Error('timeout waiting for battery response');
  };
}

async function withExchange(fake, fn) {
  const exchange = require('../src/main/hid/drivers/exchange');
  const original = exchange.exchange;
  delete require.cache[require.resolve('../src/main/hid/drivers/hidpp')];
  exchange.exchange = fake;
  try {
    await fn(require('../src/main/hid/drivers/hidpp'));
  } finally {
    exchange.exchange = original;
    delete require.cache[require.resolve('../src/main/hid/drivers/hidpp')];
  }
}

test('identify: the G913 TKL gives the same identity on its cable and through the receiver', async () => {
  const calls = [];
  await withExchange(keyboard(calls), async (hidpp) => {
    assert.equal(await hidpp.identify(cable), G913);
    assert.equal(await hidpp.identify(child), G913);
    assert.deepEqual(calls.map((c) => c.device), [0xff, 0xff, 1, 1]);
  });
});

test('identify: two units of one model differ', async () => {
  const other = [...G913_INFO];
  other[4] = 0x79; // unit ID 12345679
  await withExchange(keyboard([], { info: other }), async (hidpp) => {
    const id = await hidpp.identify(cable);
    assert.equal(id, 'logi:b35f408ec343:12345679');
    assert.notEqual(id, G913);
  });
});

test('identify: no usable unit id gives null', async () => {
  for (const unit of [[0, 0, 0, 0], [0xff, 0xff, 0xff, 0xff]]) {
    const info = [...G913_INFO];
    info.splice(1, 4, ...unit);
    await withExchange(keyboard([], { info }), async (hidpp) => {
      assert.equal(await hidpp.identify(cable), null);
    });
  }
});

test('identify: a reply too short to hold the unit ID and the model ID gives null', async () => {
  // replyTo accepts any frame of 6 bytes or more, so the params can stop anywhere.
  const fake = async (channel, request, accept) => {
    const [, device, index, fnSw] = request;
    if (index === 0) return accept(pad([0x11, device, 0x00, fnSw, 0x02], 20));
    return accept([0x11, device, index, fnSw, 0x05, 0x01]);
  };
  await withExchange(fake, async (hidpp) => {
    assert.equal(await hidpp.identify(cable), null);
  });
  const hidpp = require('../src/main/hid/drivers/hidpp');
  assert.equal(hidpp.identityFromInfo(G913_INFO.slice(0, 12)), null, 'modelId cut short');
  assert.equal(hidpp.identityFromInfo(G913_INFO.slice(0, 13)), G913, '13 bytes are enough');
});

test('identify: no 0x0003 feature gives null', async () => {
  const calls = [];
  await withExchange(keyboard(calls, { featureIndex: 0 }), async (hidpp) => {
    assert.equal(await hidpp.identify(cable), null);
    assert.deepEqual(calls.map((c) => c.index), [0], 'getDeviceInfo is never sent');
  });
});

test('identify: a silent device throws', async () => {
  await withExchange(keyboard([], { silent: true }), async (hidpp) => {
    await assert.rejects(hidpp.identify(child), /^Error: timeout waiting/);
  });
});

test('identify: a receiver card is never asked', async () => {
  const calls = [];
  await withExchange(keyboard(calls), async (hidpp) => {
    assert.equal(await hidpp.identify(receiverCard), null);
    assert.equal(calls.length, 0);
  });
});

test('identify: the c547 receiver itself is never asked (its devices are split into their own cards)', async () => {
  const calls = [];
  await withExchange(keyboard(calls), async (hidpp) => {
    assert.equal(await hidpp.identify({ ...receiverCard, productId: 0xc547 }), null);
    assert.equal(calls.length, 0);
  });
});

test('identify: a single-device Lightspeed receiver (c539) gives the same identity as the cable', async () => {
  const calls = [];
  await withExchange(keyboard(calls), async (hidpp) => {
    assert.equal(await hidpp.identify(cable), G913);
    assert.equal(await hidpp.identify(singleReceiver), G913);
    assert.deepEqual(calls.map((c) => c.device), [0xff, 0xff, 1, 1], 'the receiver asks slot 1');
  });
});

test('identify: a single-device receiver takes the first slot that answers', async () => {
  const calls = [];
  const inner = keyboard(calls);
  const fake = async (channel, request, accept) => {
    const [, device, index, fnSw] = request;
    if (device === 1) {
      calls.push({ device, index });
      return accept([0x10, device, 0x8f, index, fnSw, 0x08, 0x00]); // receiver: unknown device
    }
    return inner(channel, request, accept);
  };
  await withExchange(fake, async (hidpp) => {
    assert.equal(await hidpp.identify({ ...singleReceiver, productId: 0xc53f }), G913);
    assert.deepEqual(calls.map((c) => c.device), [1, 2, 2]);
  });
});

test('identify: a single-device receiver with its device off throws, so it is asked again later', async () => {
  const fake = async (channel, request, accept) => {
    const [, device, index, fnSw] = request;
    return accept([0x10, device, 0x8f, index, fnSw, 0x09, 0x00]);
  };
  await withExchange(fake, async (hidpp) => {
    await assert.rejects(hidpp.identify(singleReceiver), /^Error: device is off/);
  });
});

test('identify: a single-device receiver whose device is silent throws', async () => {
  await withExchange(keyboard([], { silent: true }), async (hidpp) => {
    await assert.rejects(hidpp.identify(singleReceiver), /^Error: timeout waiting/);
  });
});

test('identityFromInfo reads unit ID at [1..4] and modelId at [7..12]', () => {
  const hidpp = require('../src/main/hid/drivers/hidpp');
  assert.equal(hidpp.identityFromInfo(G913_INFO), G913);
  assert.equal(hidpp.identityFromInfo([0x05, 0, 0, 0, 0, 0x00, 0x0e, 0xb3, 0x5f, 0x40, 0x8e, 0xc3, 0x43]), null);
});

test('hidpp asks the poller to identify', () => {
  assert.equal(require('../src/main/hid/drivers/hidpp').needsIdentify, true);
});

// A mouse on receiver slot 2 laid out like the G502 X (0x0003 at index 02, 0x1004 at index 06).
// The first request after `lateAfter` gets that request's late reply delivered before its own,
// the way a reply that missed its 400 ms arrives during the next exchange on the channel.
const MOUSE_INFO = [0x05, 0xaa, 0xbb, 0xcc, 0xdd, 0x00, 0x0e, 0x40, 0x9f, 0xc0, 0x98, 0x00, 0x00, 0x04, 0x00, 0x00];
const MOUSE_FW = [0x01, 0x42, 0x4c, 0x31, 0x48, 0x00, 0x00, 0x14]; // getFwInfo(0): type 1 (bootloader) "BL1"
const MOUSE_BATTERY = [78, 0x04, 0x00, 0x00]; // 0x1004 getStatus: 78 %, good, discharging
const mouse = { product: 'G502 X LS', vendorId: 0x046d, productId: 0xc547, channels: [{ path: 'm', usagePage: 0xff00, usage: 0x02 }], receiver: { slot: 2, wpid: 0x409f, kind: 2 } };

function slowMouse(lateAfter) {
  let late = null;
  return async (channel, request, accept) => {
    const [, device, index, fnSw] = request;
    const reply = (params) => pad([0x11, device, index, fnSw, ...params], 20);
    let own;
    if (index === 0) {
      const feature = (request[4] << 8) | request[5];
      own = reply([feature === 0x0003 ? 0x02 : feature === 0x1004 ? 0x06 : 0x00]);
    } else if (index === 0x02) own = reply(fnSw >> 4 === 0 ? MOUSE_INFO : MOUSE_FW);
    else if (index === 0x06) own = reply(fnSw >> 4 === 1 ? MOUSE_BATTERY : [0x0f, 0x03]);
    if (late) {
      const stale = late;
      late = null;
      const taken = accept(stale);
      if (taken !== null && taken !== undefined) return taken;
    }
    if (lateAfter(request)) {
      late = own;
      throw new Error('timeout waiting for battery response');
    }
    return accept(own);
  };
}
const isGetFeature = (feature) => (request) => request[2] === 0 && ((request[4] << 8) | request[5]) === feature;

test('identify: its late getFeature reply is not taken as the battery feature index', async () => {
  let once = true;
  const fake = slowMouse((r) => isGetFeature(0x0003)(r) && once && !(once = false));
  await withExchange(fake, async (hidpp) => {
    await assert.rejects(hidpp.identify(mouse), /^Error: timeout waiting/);
    assert.deepEqual(await hidpp.readBattery(mouse), { capacity: 78, charging: false });
  });
});

test('identify: a late battery getFeature reply is not taken as the 0x0003 index', async () => {
  let once = true;
  const fake = slowMouse((r) => isGetFeature(0x1004)(r) && once && !(once = false));
  await withExchange(fake, async (hidpp) => {
    await assert.rejects(hidpp.readBattery(mouse));
    assert.equal(await hidpp.identify(mouse), 'logi:409fc0980000:aabbccdd');
  });
});
