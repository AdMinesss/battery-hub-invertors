const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { connectionProfile, readBattery } = require('../src/main/deye');

const PROFILE = { host: '127.0.0.1', port: 502, unitId: 7, family: 'single' };

async function serve(t, replyTo) {
  const sockets = new Set();
  const requests = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let request = Buffer.alloc(0);
    socket.on('data', (bytes) => {
      request = Buffer.concat([request, bytes]);
      if (request.length < 12) return;
      requests.push(request);
      replyTo(socket, request);
    });
  });
  server.listen(0, PROFILE.host);
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return { profile: { ...PROFILE, port: server.address().port }, requests };
}

test('Deye validates a TCP endpoint, unit ID and register map', () => {
  assert.deepEqual(connectionProfile({ host: ' 127.0.0.1 ', family: 'single' }), { ...PROFILE, unitId: 1 });
  for (const invalid of [{ host: 'http://127.0.0.1' }, { port: 65536 }, { unitId: 0 }, { family: 'unknown' }]) {
    assert.equal(connectionProfile({ ...PROFILE, ...invalid }), null);
  }
});

test('Deye reads the single-phase battery block with FC03 and decodes a split response', async (t) => {
  const { profile, requests } = await serve(t, (socket, request) => {
    const reply = Buffer.concat([request.subarray(0, 2), Buffer.from('0000001307031014b4004900000000000000000000fb2e', 'hex')]);
    const stale = Buffer.from(reply);
    stale[1] ^= 1;
    socket.write(Buffer.concat([stale, reply.subarray(0, 4)]));
    setTimeout(() => socket.end(reply.subarray(4)), 20);
  });
  assert.deepEqual(await readBattery(profile), { capacity: 73, charging: true });
  assert.equal(requests[0].subarray(2).toString('hex'), '00000006070300b70008');
});

test('Deye reads the primary battery on the three-phase map, including zero SOC', async (t) => {
  const { profile, requests } = await serve(t, (socket, request) => {
    socket.end(Buffer.concat([request.subarray(0, 2), Buffer.from('0000000b07030814b40000005f0258', 'hex')]));
  });
  assert.deepEqual(await readBattery({ ...profile, family: 'three' }), { capacity: 0, charging: false });
  assert.equal(requests[0].subarray(2).toString('hex'), '000000060703024b0004');
});

test('Deye surfaces Modbus exceptions and rejects an unpopulated battery block', async (t) => {
  const frames = ['00000003078302', '0000000b0703080000000000000000'];
  const { profile } = await serve(t, (socket, request) => {
    socket.end(Buffer.concat([request.subarray(0, 2), Buffer.from(frames.shift(), 'hex')]));
  });
  await assert.rejects(readBattery({ ...profile, family: 'three' }), { code: 'registers', message: 'Deye Modbus exception 2' });
  await assert.rejects(readBattery({ ...profile, family: 'three' }), { code: 'registers', message: 'Invalid Deye battery reading' });
});
