// Regenerate docs/screenshot.png for the README.
//
//   npx electron scripts/screenshot.js
//   npx electron scripts/screenshot.js --store   Microsoft Store size (at least 1366x768), to dist/store
//
// Loads the real renderer with no preload, so src/renderer/mock.js installs its demo
// devices (covering healthy / low / charging / offline states). Capture is done with
// webContents.capturePage(), which reads the window's own compositor output — it never
// touches the desktop, so nothing outside the app can end up in the image.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const STORE = process.argv.includes('--store');
const OUT = STORE ? path.join(__dirname, '..', 'dist', 'store', 'store-screenshot.png') : path.join(__dirname, '..', 'docs', 'screenshot.png');
const WIDTH = STORE ? 1366 : 1000;
const HEIGHT = STORE ? 768 : 880;

app.disableHardwareAcceleration(); // match the app's own runtime config

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: true, // hidden windows don't run the cards' entry animation, so they would never appear
    skipTaskbar: true,
    frame: false,
    backgroundColor: '#1f2226',
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });

  win.setOpacity(0);
  await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  // let entry animations settle and the gauges finish their sweep
  await new Promise((r) => setTimeout(r, 2500));
  // The Store updates its copy itself, so its picture has no "Update ready" banner (mock.js shows one).
  if (STORE) await win.webContents.executeJavaScript("document.getElementById('update-banner').hidden = true");
  await new Promise((r) => setTimeout(r, 300));

  const image = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, image.toPNG());
  console.log(`wrote ${OUT} (${fs.statSync(OUT).size} bytes)`);

  win.destroy();
  app.quit();
});
