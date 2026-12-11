const { createConnection, isIPv4 } = require('node:net');

const DRIVER_ID = 'luxpower';
const DEFAULT_PORT = 8000;
const TRANSLATED_DATA = 0xc2;
const READ_INPUT = 0x04;
const HEADER_SIZE = 20;
const REGISTER_COUNT = 40;
const VALUES_OFFSET = 35;
const MAX_PACKET_SIZE = 512;

function connectionProfile(input) {
  const trim = (value) => typeof value === 'string' ? value.trim() : '';
  const host = trim(input?.host);
  const port = input?.port ?? DEFAULT_PORT;
  const dongleSerial = trim(input?.dongleSerial);
  const inverterSerial = trim(input?.inverterSerial);
  const serial = /^[A-Za-z0-9]{10}$/;
  if (!isIPv4(host) || !Number.isInteger(port) || port < 1 || port > 65535 || !serial.test(dongleSerial) || !serial.test(inverterSerial)) return null;
  return { host, port, dongleSerial: dongleSerial.toUpperCase(), inverterSerial: inverterSerial.toUpperCase() };
}

function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xa001 : 0);
  }
  return crc;
}

// LuxPower's local TCP envelope wraps function 04 with both hardware serials.
// https://github.com/totaldebug/luxmodbus#the-frame
function requestFor({ dongleSerial, inverterSerial }) {
  const request = Buffer.alloc(38);
  request.set([0xa1, 0x1a, 1, 0, 32, 0, 1, TRANSLATED_DATA]);
  request.write(dongleSerial, 8, 'ascii');
  request.writeUInt16LE(18, 18);
  request[21] = READ_INPUT;
  request.write(inverterSerial, 22, 'ascii');
  request.writeUInt16LE(0, 32);
  request.writeUInt16LE(REGISTER_COUNT, 34);
  request.writeUInt16LE(crc16(request.subarray(HEADER_SIZE, 36)), 36);
  return request;
}

function readingFrom(packet, { dongleSerial, inverterSerial }) {
  if (packet[7] !== TRANSLATED_DATA || packet.toString('latin1', 8, 18) !== dongleSerial) return null;
  if (packet.length < 34) return null;
  if (packet.toString('latin1', 22, 32) !== inverterSerial) return null;

  const version = packet.readUInt16LE(2);
  const crcOffset = packet.length - 2;
  if (packet[21] === (READ_INPUT | 0x80)) throw new Error('LuxPower refused the input register read');
  if (packet[21] !== READ_INPUT || packet.readUInt16LE(32) !== 0) return null;
  if ((version !== 2 && version !== 5) || packet.readUInt16LE(18) !== packet.length - HEADER_SIZE ||
      packet[34] !== REGISTER_COUNT * 2 || crcOffset !== VALUES_OFFSET + REGISTER_COUNT * 2 ||
      packet.readUInt16LE(crcOffset) !== crc16(packet.subarray(HEADER_SIZE, crcOffset))) {
    throw new Error('Invalid LuxPower input register response');
  }

  // Input register 5 packs SOC into its low byte. Registers 10 and 11 are charge and discharge power.
  const capacity = packet[VALUES_OFFSET + 5 * 2];
  if (capacity > 100) throw new Error('Invalid LuxPower battery level');
  const charge = packet.readUInt16LE(VALUES_OFFSET + 10 * 2);
  const discharge = packet.readUInt16LE(VALUES_OFFSET + 11 * 2);
  return { capacity, charging: charge > discharge };
}

function tcpError(code) {
  const error = new Error('Could not connect to LuxPower');
  error.code = code;
  return error;
}

async function readBattery(input, { timeoutMs = 4000 } = {}) {
  const profile = connectionProfile(input);
  if (!profile) throw new Error('Invalid LuxPower connection settings');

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
      finish(connected ? new Error('LuxPower timed out') : tcpError('unreachable'));
    }, timeoutMs);
    socket.once('connect', () => {
      connected = true;
      socket.write(requestFor(profile));
    });
    socket.once('error', (error) => {
      if (connected) finish(new Error('LuxPower closed the connection'));
      else finish(tcpError(error.code === 'ECONNREFUSED' ? 'refused' : 'unreachable'));
    });
    socket.once('end', () => finish(new Error('LuxPower closed the connection')));
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      try {
        while (pending.length >= 6) {
          const size = 6 + pending.readUInt16LE(4);
          if (pending.readUInt16BE(0) !== 0xa11a || size < 18 || size > MAX_PACKET_SIZE) {
            throw new Error('Invalid LuxPower packet');
          }
          if (pending.length < size) return;
          const reading = readingFrom(pending.subarray(0, size), profile);
          if (reading) {
            finish(null, reading);
            return;
          }
          pending = pending.subarray(size);
        }
      } catch (e) {
        finish(e);
      }
    });
  });
}

module.exports = { DRIVER_ID, connectionProfile, readBattery };
