const { createConnection, isIPv4 } = require('node:net');

const DRIVER_ID = 'deye';
const READ_HOLDING = 0x03;
const MAPS = new Map([
  ['single', { voltage: 183, soc: 184, power: 190 }],
  ['three', { voltage: 587, soc: 588, power: 590 }],
]); // https://modbusmanager.com/deye-sunsynk-growatt-modbus.html

function connectionProfile(input) {
  const host = typeof input?.host === 'string' ? input.host.trim() : '';
  const { port = 502, unitId = 1, family } = input || {};
  if (!isIPv4(host) || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(unitId) || unitId < 1 || unitId > 247 || !MAPS.has(family)) return null;
  return { host, port, unitId, family };
}

function errorWithCode(message, code) {
  return Object.assign(new Error(message), { code });
}

let transactionId = 0;
async function readBattery(input, { timeoutMs = 4000 } = {}) {
  const profile = connectionProfile(input);
  if (!profile) throw new Error('Invalid Deye connection settings');
  const map = MAPS.get(profile.family);
  const count = map.power - map.voltage + 1;
  const request = Buffer.alloc(12);
  transactionId = (transactionId + 1) & 0xffff;
  request.writeUInt16BE(transactionId, 0);
  request.writeUInt16BE(6, 4); // unit ID + function + register address + register count
  request[6] = profile.unitId;
  request[7] = READ_HOLDING;
  request.writeUInt16BE(map.voltage, 8);
  request.writeUInt16BE(count, 10);

  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: profile.host, port: profile.port });
    let connected = false;
    let pending = Buffer.alloc(0);
    const finish = (error, reading) => {
      clearTimeout(deadline);
      socket.destroy();
      if (error) reject(error);
      else resolve(reading);
    };
    const deadline = setTimeout(() => {
      finish(errorWithCode('Deye timed out', connected ? 'connection' : 'unreachable'));
    }, timeoutMs);
    socket.once('connect', () => { connected = true; socket.write(request); });
    socket.once('error', (error) => {
      const code = connected ? 'connection' : error.code === 'ECONNREFUSED' ? 'refused' : 'unreachable';
      finish(errorWithCode('Deye connection failed', code));
    });
    socket.once('end', () => finish(new Error('Deye closed the connection')));
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      try {
        while (pending.length >= 6) {
          const length = pending.readUInt16BE(4);
          if (pending.readUInt16BE(2) !== 0 || length < 3 || length > 254) throw new Error('Invalid Modbus TCP header');
          const size = 6 + length;
          if (pending.length < size) return;
          const reply = pending.subarray(0, size);
          pending = pending.subarray(size);
          if (reply.readUInt16BE(0) !== request.readUInt16BE(0) || reply[6] !== profile.unitId) continue;
          if (reply[7] === (READ_HOLDING | 0x80) && length === 3) {
            throw errorWithCode(`Deye Modbus exception ${reply[8]}`, 'registers');
          }
          if (reply[7] !== READ_HOLDING || reply[8] !== count * 2 || length !== 3 + count * 2) {
            throw new Error('Invalid Deye register response');
          }
          const voltage = reply.readUInt16BE(9);
          const capacity = reply.readUInt16BE(9 + (map.soc - map.voltage) * 2);
          if (!voltage || voltage === 0xffff || capacity > 100) throw errorWithCode('Invalid Deye battery reading', 'registers');
          const power = reply.readInt16BE(9 + (map.power - map.voltage) * 2);
          finish(null, { capacity, charging: power < 0 });
          return;
        }
      } catch (error) {
        finish(error);
      }
    });
  });
}

module.exports = { DRIVER_ID, connectionProfile, readBattery };
