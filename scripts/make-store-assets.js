// Draws the Start menu, taskbar and Store tile images of the Microsoft Store package into
// packaging/store/appx (electron-builder packs them; see packaging/store/store.config.js).
// Same art as the app icon (scripts/make-icon.js): the 3D render, and the hand-tuned flat mark at
// 16, 20, 24 and 32 px, where the render turns to mush. Run with Electron:
//
//   npx electron scripts/make-store-assets.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { flat } = require('./brand-marks');

const OUT = path.join(__dirname, '..', 'packaging', 'store', 'appx');
const RENDER = path.join(__dirname, '..', 'assets', 'brand', 'watcher.png');
// The sizes brand-marks.js draws by hand. The others are the render, scaled.
const FLAT_SIZES = [16, 20, 24, 32];
const toDataUrl = (type, data) => `data:${type};base64,${Buffer.from(data).toString('base64')}`;

// Each image: its file name, canvas size, and how tall the mark is in it (a share of the height).
// Tiles leave room around the mark, as Windows' own tiles do; the small icons fill their square.
const IMAGES = [];
const add = (name, w, h, share) => IMAGES.push({ name, w, h, share });
for (const [scale, k] of [[100, 1], [200, 2], [400, 4]]) {
  add(`StoreLogo.scale-${scale}.png`, 50 * k, 50 * k, 1);
  add(`Square44x44Logo.scale-${scale}.png`, 44 * k, 44 * k, 1);
  add(`Square150x150Logo.scale-${scale}.png`, 150 * k, 150 * k, 0.66);
  add(`Wide310x150Logo.scale-${scale}.png`, 310 * k, 150 * k, 0.66);
  add(`SmallTile.scale-${scale}.png`, 71 * k, 71 * k, 0.8);
  add(`LargeTile.scale-${scale}.png`, 310 * k, 310 * k, 0.6);
}
// The taskbar, Alt+Tab and the Start list ask for exact pixel sizes. "unplated" is the icon
// without a coloured plate behind it, which is what Windows 10 and 11 show on the taskbar.
for (const size of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]) {
  add(`Square44x44Logo.targetsize-${size}.png`, size, size, 1);
  add(`Square44x44Logo.targetsize-${size}_altform-unplated.png`, size, size, 1);
  add(`Square44x44Logo.targetsize-${size}_altform-lightunplated.png`, size, size, 1);
}

const drawScript = (src, w, h, mark) => `
(async () => {
  const im = new Image();
  im.src = ${JSON.stringify(src)};
  await im.decode();
  // Halve step by step down to the target: one big jump down blurs the render.
  let from = im, side = im.naturalWidth;
  while (side > ${mark} * 2) {
    side = Math.ceil(side / 2);
    const step = document.createElement('canvas'); step.width = step.height = side;
    const sx = step.getContext('2d'); sx.imageSmoothingQuality = 'high';
    sx.drawImage(from, 0, 0, side, side);
    from = step;
  }
  const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h};
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  x.drawImage(from, Math.round((${w} - ${mark}) / 2), Math.round((${h} - ${mark}) / 2), ${mark}, ${mark});
  return c.toDataURL('image/png');
})()
`;

app.whenReady().then(main).catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => app.quit());

async function main() {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const render = toDataUrl('image/png', fs.readFileSync(RENDER));
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  for (const { name, w, h, share } of IMAGES) {
    const mark = Math.round(Math.min(w, h) * share);
    const src = FLAT_SIZES.includes(mark) ? toDataUrl('image/svg+xml', flat(mark)) : render;
    const url = await win.webContents.executeJavaScript(drawScript(src, w, h, mark));
    fs.writeFileSync(path.join(OUT, name), Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(`Wrote ${IMAGES.length} images to ${path.relative(process.cwd(), OUT)}`);
}
