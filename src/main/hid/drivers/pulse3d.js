// Sony PULSE 3D on its 2.4 GHz dongle (054c:0d5e, issue #295) and the Sony Gold / Platinum wireless
// headsets on their licensed dongles (12ba:0035, 12ba:0050), which push the same report.
//
// The dongle is never asked anything: it pushes an 8-byte status report B0 on 0xFF01/0x0020 when
// something changes (power, a button, volume, the charger, a battery step about hourly):
//
//   B0 <volume> <balance> <level> <flags> .. 11 ..    level 0-100, or 0x80 while charging (no level)
//                                                     flags bit 3 = headset connected
//
// From HeadsetControl (sony_pulse_3d.hpp) and hid-playstation-headset for the Gold/Platinum, as
// Wireless-Device-Battery-Monitor documents them (sony_pulse3d.rs; the Gold's reports checked there).
// Windows only keeps input reports for a handle that is open, and the session keeps this one open
// between polls, so each poll reads what arrived since the last one. The level is remembered, since a
// report can come an hour after the last; on each new handle, the current report is asked for once
// with HidD_GetInputReport, which some dongles answer.
const { execFile } = require('child_process');
const path = require('path');
const session = require('../session');

const PRODUCTS = new Map([[0x054c, new Set([0x0d5e])], [0x12ba, new Set([0x0035, 0x0050])]]);
const STATUS = 0xb0;
const CHARGING = 0x80;
const CONNECTED = 0x08;
const REPORT_SIZE = 8;
const SCRIPT = path.join(__dirname, '..', 'get-input-report.ps1');

const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff01 && c.usage === 0x20) || null;

function matches(logicalDevice) {
  const products = PRODUCTS.get(logicalDevice.vendorId);
  return !!products && products.has(logicalDevice.productId) && !!channelOf(logicalDevice);
}

// One status report merged into the last known state. A charging report carries no level.
function remember(last, f) {
  if (!f || f.length < REPORT_SIZE || f[0] !== STATUS) return last;
  const level = f[3];
  const connected = (f[4] & CONNECTED) !== 0;
  if (level === CHARGING) return { capacity: last && last.capacity, charging: true, connected };
  if (level > 100) return last;
  return { capacity: level, charging: false, connected };
}

function askOnce(channelPath) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, channelPath, String(STATUS), String(REPORT_SIZE)],
      { windowsHide: true, timeout: 6000 }, (err, stdout) => resolve(err ? null : Array.from(Buffer.from(String(stdout).trim(), 'hex'))));
  });
}

const states = new Map(); // channel path -> { capacity, charging, connected }
const asked = new Set();
const handles = new Map(); // channel path -> the handle the remembered state was read on

// Reports that arrive while no handle is open are lost (after a failed read, or the dongle being
// unplugged), so a remembered "charging" can't be trusted across a new handle: the report that said
// the charger came off may be one of them, and a stuck "charging" also holds back low-battery alerts.
// The level is kept, and the dongle is asked once more.
function forgetOnNewHandle(channelPath, dev) {
  if (handles.get(channelPath) === dev) return;
  if (handles.has(channelPath)) {
    const state = states.get(channelPath);
    if (state) states.set(channelPath, { ...state, charging: false });
    asked.delete(channelPath);
  }
  handles.set(channelPath, dev);
}

async function readBattery(logicalDevice) {
  const channel = channelOf(logicalDevice);
  if (!channel) throw new Error('no status channel');
  const dev = await session.acquire(channel.path);
  forgetOnNewHandle(channel.path, dev);
  let state = states.get(channel.path) || null;
  for (const f of await session.readQueued(channel.path, dev)) state = remember(state, f);
  if (!asked.has(channel.path)) {
    asked.add(channel.path);
    state = remember(state, await askOnce(channel.path)); // once per handle; no answer keeps the state
  }
  if (state) states.set(channel.path, state);
  if (!state) throw new Error('waiting for headset update');
  if (!state.connected) throw new Error('headset is off');
  if (typeof state.capacity !== 'number' || state.capacity < 1) throw new Error('waiting for headset update');
  return { capacity: state.capacity, charging: state.charging };
}

module.exports = { id: 'pulse3d', matches, readBattery, remember };
