const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// A newly built panel can gain and lose focus while its page loads. That blur must not cancel the
// open the click asked for; a real close (opening the app) while it loads must.
const wins = [];
class FakeWindow {
  constructor() { this.handlers = {}; this.once_ = {}; this.visible = false; this.loading = true; this.shown = 0; wins.push(this);
    const self = this;
    this.webContents = { isLoading: () => self.loading, send() {}, once: (ev, fn) => { self.once_[ev] = fn; } };
  }
  loadFile() {} once() {} on(ev, fn) { this.handlers[ev] = fn; }
  destroy() {} isDestroyed() { return false; } isVisible() { return this.visible; }
  show() { this.visible = true; this.shown++; } focus() {} hide() { this.visible = false; } setBounds() {}
  finishLoad() { this.loading = false; const fn = this.once_['did-finish-load']; delete this.once_['did-finish-load']; if (fn) fn(); }
}
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { BrowserWindow: FakeWindow, screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) } };
  if (request === './store') return { getSetting: () => true };
  return load.call(this, request, ...rest);
};
delete require.cache[require.resolve('../src/main/flyout')];
const flyout = require('../src/main/flyout');
Module._load = load;
const bounds = { x: 1800, y: 1050, width: 24, height: 24 };

test('a panel that blurs while loading still opens; one closed while loading does not', async () => {
  flyout.toggle(bounds, []);
  const first = wins.at(-1);
  first.handlers.blur(); // focus moved while the page loaded, before it was shown
  first.finishLoad();
  assert.equal(first.shown, 1, 'the click opens the panel');
  first.handlers.blur(); // clicked elsewhere: the panel on screen closes
  assert.equal(first.visible, false);

  flyout.destroy();
  await new Promise((r) => setTimeout(r, 300)); // past the guard that ignores the click that closed it
  flyout.toggle(bounds, []);
  const second = wins.at(-1);
  assert.notEqual(second, first);
  flyout.hide(); // the double-click opened the app while the panel loaded
  second.finishLoad();
  assert.equal(second.shown, 0, 'it does not pop up over the app');
});
