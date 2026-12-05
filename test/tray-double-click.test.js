const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// Every tray icon, in both modes: a click opens the panel, a double-click opens the app.
const icons = [];
class FakeTray {
  constructor() { this.events = {}; this.alive = true; icons.push(this); }
  on(name, fn) { this.events[name] = fn; }
  setImage() {} setToolTip() {} setContextMenu() {} destroy() { this.alive = false; }
  getBounds() { return { x: 1 }; }
}
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { Tray: FakeTray, Menu: { buildFromTemplate: (t) => t }, nativeImage: { createFromPath: () => ({}) } };
  if (request === './lang') return { tr: (text) => text };
  return load.call(this, request, ...rest);
};
delete require.cache[require.resolve('../src/main/tray')];
const tray = require('../src/main/tray');
Module._load = load;
tray.start();

test('a tray icon opens the panel on click and the app on double-click, in both tray modes', () => {
  const seen = [];
  tray.setHandlers(() => seen.push('open'), () => seen.push('quit'), (b) => seen.push(`panel:${b.x}`));
  for (const mode of ['list', 'device']) {
    seen.length = 0;
    tray.setMode(mode);
    tray.updateDevice('m', { name: 'Mouse', capacity: 80, charging: false, offline: false });
    const shown = icons.filter((i) => i.alive);
    assert.ok(shown.length > 0, `${mode}: an icon shows`);
    for (const icon of shown) {
      icon.events.click();
      icon.events['double-click']();
    }
    assert.deepEqual(seen.slice(0, 2), ['panel:1', 'open'], mode);
  }
});
