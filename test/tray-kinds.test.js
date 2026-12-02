const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { TRAY_KINDS, iconFor, deviceIconName } = require('../src/renderer/icons');

const TRAY = path.join(__dirname, '..', 'assets', 'tray');

test('every device type with tray pictures has one for each level, charging and offline', () => {
  const states = [...Array(21).keys()].map((i) => String(i * 5)).concat(['charging', 'offline']);
  for (const kind of TRAY_KINDS) {
    for (const state of states) assert.ok(fs.existsSync(path.join(TRAY, `tray-${kind}-${state}.png`)), `tray-${kind}-${state}.png`);
  }
});

test('the tray picks the type the card shows, including a chosen icon', () => {
  assert.strictEqual(deviceIconName({ product: 'G502 X LIGHTSPEED', driverId: 'hidpp' }), 'mouse');
  assert.strictEqual(deviceIconName({ product: 'Receiver', driverId: 'hidpp', customIcon: 'keyboard' }), 'keyboard');
  assert.strictEqual(deviceIconName({ product: 'DualSense', driverId: 'playstation' }), 'controller');
  assert.strictEqual(deviceIconName({ product: 'Razer Barracuda X Chroma', driverId: 'tabled' }), 'headset');
});

test('a Logitech G keyboard named "Keyboard" is a keyboard, mice stay mice', () => {
  assert.strictEqual(iconFor('G913 TKL LIGHTSPEED Wireless RGB Mechanical Gaming Keyboard', 'hidpp'), 'keyboard');
  assert.strictEqual(iconFor('G502 X LIGHTSPEED', 'hidpp'), 'mouse');
  assert.strictEqual(iconFor('G903', 'hidpp'), 'mouse');
  assert.strictEqual(iconFor('MX Master 3S', 'hidpp'), 'mouse');
  assert.strictEqual(iconFor('Wireless Keyboard & Mouse', null), 'mouse');
  assert.strictEqual(iconFor('G913 TKL', 'hidpp'), 'mouse'); // the name alone can't tell
});

test('the device type from the receiver picks the icon, a chosen icon still wins', () => {
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'keyboard' }), 'keyboard');
  assert.strictEqual(deviceIconName({ product: 'G502 X LS', driverId: 'hidpp', deviceType: 'mouse' }), 'mouse');
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'keyboard', customIcon: 'headset' }), 'headset');
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'keyboard', customIcon: '🖱️' }), 'mouse');
  assert.strictEqual(deviceIconName({ product: 'G913 TKL', driverId: 'hidpp', deviceType: 'nonsense' }), 'mouse');
});
