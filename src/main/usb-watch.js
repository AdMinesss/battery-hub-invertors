// Runs usb-watch.exe (src/main/batteries/UsbWatch.cs), which Windows tells the moment a HID device is
// plugged in or pulled out, and calls onChange once things settle: a device switching to its charging
// cable is then seen in a second or two, not at the next USB scan. Without the exe (not on Windows, or
// it couldn't be built) nothing runs and the regular scans still see the change, only later.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const PROGRAM = path.join(__dirname, 'usb-watch.exe');
const SETTLE_MS = 1500; // one device brings several collections, one after another
const RESTART_MS = 10000;
const MAX_RESTARTS = 5;

let child = null;
let wanted = false;
let restarts = 0;
let settleTimer = null;

function start(onChange) {
  wanted = true;
  if (child || process.platform !== 'win32' || !fs.existsSync(PROGRAM)) return false;
  try {
    child = spawn(PROGRAM, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  } catch (_) {
    child = null;
    return false;
  }
  const self = child;
  readline.createInterface({ input: self.stdout }).on('line', (line) => {
    if (!/^(arrival|removal) /.test(line)) return;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { settleTimer = null; onChange(); }, SETTLE_MS);
  });
  const ended = () => {
    if (child !== self) return;
    child = null;
    // It only stops on its own if something went wrong: start it again a few times.
    if (wanted && restarts++ < MAX_RESTARTS) setTimeout(() => { if (wanted && !child) start(onChange); }, RESTART_MS);
  };
  self.on('error', ended);
  self.on('exit', ended);
  return true;
}

function stop() {
  wanted = false;
  clearTimeout(settleTimer);
  settleTimer = null;
  if (child) {
    const old = child;
    child = null;
    try { old.stdin.end(); } catch (_) {}
    try { old.kill(); } catch (_) {}
  }
}

module.exports = { start, stop };
