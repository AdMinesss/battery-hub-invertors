const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { connectionProfile, readBattery } = require('../src/main/luxpower');

const PROFILE = { host: '127.0.0.1', dongleSerial: 'BA12345678', inverterSerial: '1234567890' };
const REQUEST = 'a11a0100200001c242413132333435363738120000043132333435363738393000002800add6';
const HEARTBEAT = Buffer.from('a11a02000d0001c14241313233343536373800', 'hex');

// Independently encoded fixtures with a full 40-register input block. The SOC byte follows
// the voltage word and shares a register with SOH (0x5f). CRC bytes are fixed per fixture.
function response(version, soc, charge, discharge, crc) {
  return Buffer.from(`a11a${version}006f0001c2424131323334353637386100010431323334353637383930000050` +
    `00000000000000000802${soc}5f0000000000000000${charge}${discharge}${'0000'.repeat(28)}${crc}`, 'hex');
}

async function serve(t, handle) {
  const server = createServer(handle);
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, PROFILE.host);
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return { ...PROFILE, port: server.address().port };
}

test('LuxPower validates addresses, ports and serial numbers before dialing', () => {
  assert.deepEqual(connectionProfile({ ...PROFILE, host: ' 127.0.0.1 ', dongleSerial: 'ba12345678' }), { ...PROFILE, port: 8000 });
  for (const invalid of [{ host: 'localhost' }, { port: 0 }, { port: 65536 }, { inverterSerial: '123456789!' }, { dongleSerial: 'too short' }]) {
    assert.equal(connectionProfile({ ...PROFILE, ...invalid }), null);
  }
});

test('LuxPower reads input registers through split TCP frames and skips other packets', async (t) => {
  const readings = response('02', '49', 'b004', '0000', '9b01');
  const unrelated = Buffer.from(readings);
  unrelated[22] = 0x39;
  const requests = [];
  const profile = await serve(t, (socket) => {
    socket.on('data', (bytes) => {
      requests.push(bytes);
      if (Buffer.concat(requests).length !== 38) return;
      socket.write(Buffer.concat([HEARTBEAT, unrelated, readings.subarray(0, 5)]));
      setTimeout(() => socket.end(readings.subarray(5)), 20);
    });
  });
  assert.deepEqual(await readBattery(profile), { capacity: 73, charging: true });
  assert.equal(Buffer.concat(requests).toString('hex'), REQUEST);
});

test('LuxPower reads a zero SOC on discharge and an idle full battery', async (t) => {
  const frames = [response('05', '00', '0000', '5802', '4db0'), response('02', '64', '0000', '0000', 'f1b9')];
  const profile = await serve(t, (socket) => socket.once('data', () => socket.end(frames.shift())));
  assert.deepEqual(await readBattery(profile), { capacity: 0, charging: false });
  assert.deepEqual(await readBattery(profile), { capacity: 100, charging: false });
});

test('LuxPower rejects a matching frame with bad CRC or invalid SOC', async (t) => {
  const frames = [response('02', '49', 'b004', '0000', '9b00'), response('02', 'ff', '0000', '0000', '1dba')];
  const profile = await serve(t, (socket) => socket.once('data', () => socket.end(frames.shift())));
  await assert.rejects(readBattery(profile), /Invalid LuxPower input register response/);
  await assert.rejects(readBattery(profile), /Invalid LuxPower battery level/);
});

test('LuxPower enforces a deadline while waiting for a complete response', async (t) => {
  const profile = await serve(t, (socket) => socket.once('data', () => socket.write(HEARTBEAT)));
  await assert.rejects(readBattery(profile, { timeoutMs: 100 }), /LuxPower timed out/);
});

test('LuxPower distinguishes a refused TCP connection from a missing register reply', async () => {
  const server = createServer();
  server.listen(0, PROFILE.host);
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(readBattery({ ...PROFILE, port }), { code: 'refused' });
});
