// Issue #377: a light taskbar gets the battery and device pictures in dark ink.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { Tray: class {}, Menu: { buildFromTemplate: (t) => t }, nativeImage: { createFromPath: () => ({}) } };
  return load.call(this, request, ...rest);
};
const tray = require('../src/main/tray');
Module._load = load;

test('the taskbar setting is read from reg query output', () => {
  const out = (v) => `\r\nHKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize\r\n    SystemUsesLightTheme    REG_DWORD    0x${v}\r\n`;
  assert.equal(tray.parseLightTaskbar(out(1)), true);
  assert.equal(tray.parseLightTaskbar(out(0)), false);
  assert.equal(tray.parseLightTaskbar(''), false);
});

test('every battery and device picture has a dark-ink twin for a light taskbar', () => {
  const dark = path.join(__dirname, '..', 'assets', 'tray');
  const light = path.join(__dirname, '..', 'assets', 'tray-light');
  const glyphs = fs.readdirSync(dark).filter((f) => f.startsWith('tray-'));
  assert.ok(glyphs.length > 200);
  for (const f of glyphs) assert.ok(fs.existsSync(path.join(light, f)), f);
  assert.ok(fs.existsSync(path.join(light, tray.imageFile(55, false, false, 'mouse'))));
});

test('a Bluetooth device keeps the type Windows gives it (#378)', () => {
  const system = require('../src/main/system-batteries');
  const [d] = system.parseScan('[{"id":"bt:BTHLE-DEV_F01C8A5CEAC2","name":"Rockfall 3 WL","kind":"bluetooth","capacity":80,"connected":true,"type":"keyboard"}]');
  assert.equal(d.type, 'keyboard');
  const { deviceIconName } = require('../src/renderer/icons');
  assert.equal(deviceIconName({ product: d.name, deviceType: d.type }), 'keyboard');
  assert.equal(deviceIconName({ product: d.name }), 'plug', 'the name alone says nothing');
});
