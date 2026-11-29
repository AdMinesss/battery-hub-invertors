// ATK N9 PRO headset (dongle 373b:11cb, cable 11ca; issue #289) and the first ATK N9 Ultra (dongle
// 1204, cable 1203). They aren't read over HID: the dongle also shows up as a USB serial port
// (9600 baud, 8N1), and ATK HUB talks to it there with 64-byte frames:
//
//   request  02 <cmd> <sub> 00 ...        reply  <lead> <cmd> <sub> <d0> <d1> ...
//   00 04    link: d1 = 1 while the headset is connected to the dongle
//   00 03    battery: d1 bits 0-6 = level %, bit 7 = charging
//
// From myfinder-device-battery (wushuai0802, engine/upstream-protocols.md, read off ATK HUB's "n9-pro"
// model) as Wireless-Device-Battery-Monitor documents it (atk_serial.rs). Only these two reads are
// sent. While ATK HUB holds the port, the headset can't be read.
const { execFile } = require('child_process');
const path = require('path');

const VENDOR = 0x373b;
const PRODUCTS = new Set([0x11cb, 0x11ca, 0x1204, 0x1203]);
const SCRIPT = path.join(__dirname, '..', 'serial-exchange.ps1');
const LINK = [0x00, 0x04];
const BATTERY = [0x00, 0x03];
const FRAME = 64;

function matches(logicalDevice) {
  return logicalDevice.vendorId === VENDOR && PRODUCTS.has(logicalDevice.productId);
}

const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const hex4 = (n) => n.toString(16).padStart(4, '0').toUpperCase();

// The data bytes of the frame answering [cmd, sub] in what the port returned, or null.
function findReply(bytes, [cmd, sub]) {
  for (let at = 0; at + FRAME <= bytes.length; at += FRAME) {
    if (bytes[at + 1] === cmd && bytes[at + 2] === sub) return bytes.slice(at + 3, at + FRAME);
  }
  return null;
}

function parseBattery(data) {
  if (!data || data.length < 2) return null;
  const level = data[1] & 0x7f;
  return level >= 1 && level <= 100 ? { capacity: level, charging: (data[1] & 0x80) !== 0 } : null;
}

function exchange(logicalDevice, requests) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT,
    '-Vid', hex4(logicalDevice.vendorId), '-ProductId', hex4(logicalDevice.productId),
    '-Requests', requests.map((r) => hex([0x02, ...r])).join(',')];
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', args, { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      if (err && err.code === 4) return reject(new Error('no serial port for the headset'));
      if (err && err.code === 5) return reject(new Error('serial port is busy (is ATK HUB open?)'));
      if (err) return reject(new Error('headset is not answering'));
      resolve(String(stdout).split(/\r?\n/).map((l) => Array.from(Buffer.from(l.trim(), 'hex'))));
    });
  });
}

async function readBattery(logicalDevice) {
  const [link, battery] = await exchange(logicalDevice, [LINK, BATTERY]);
  const linkData = findReply(link || [], LINK);
  if (linkData && linkData[1] !== 1) throw new Error('headset is off');
  const reading = parseBattery(findReply(battery || [], BATTERY));
  if (!reading) throw new Error('headset is not answering');
  return reading;
}

module.exports = { id: 'atk-serial', matches, readBattery, findReply, parseBattery };
