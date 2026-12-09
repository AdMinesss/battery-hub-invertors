// What differs when Battery Hub runs as the Microsoft Store (MSIX) package. Electron sets
// process.windowsStore inside a package; everywhere else (the normal installer, `npm start`) none of
// this runs.
//   - The Store updates the app, so the built-in updater stays off.
//   - "Start with Windows" is the package's startup task (packaging/store/AppxManifest.xml), turned on
//     and off by startup-task.exe (batteries/StartupTask.cs): a packaged app's registry Run key would
//     stay inside the package, where Windows never looks.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

// Must match TaskId in packaging/store/AppxManifest.xml.
const STARTUP_TASK_ID = 'BatteryHubStartup';
const HELPER = path.join(__dirname, 'startup-task.exe');
const STATES = ['Disabled', 'DisabledByUser', 'Enabled', 'DisabledByPolicy', 'EnabledByPolicy'];

const isStore = (proc = process) => proc.platform === 'win32' && !!proc.windowsStore;

// The helper's last line, as { state } or { error }.
function parseHelperOutput(stdout) {
  const line = String(stdout || '').trim().split(/\r?\n/).pop() || '';
  if (STATES.includes(line)) return { state: line };
  return { error: line.replace(/^error:\s*/, '') || 'no answer' };
}

// On means Windows will start the app at sign-in.
const isOn = (state) => state === 'Enabled' || state === 'EnabledByPolicy';

// action: 'state' | 'enable' | 'disable'. Resolves { state } or { error }, never rejects.
function startupTask(action, run = execFile) {
  return new Promise((resolve) => {
    if (!fs.existsSync(HELPER)) { resolve({ error: 'startup-task.exe is missing' }); return; }
    run(HELPER, [STARTUP_TASK_ID, action], { windowsHide: true, timeout: 10000 }, (err, stdout) => {
      const result = parseHelperOutput(stdout);
      resolve(result.state || !err ? result : { error: result.error || (err && err.message) });
    });
  });
}

module.exports = { isStore, startupTask, parseHelperOutput, isOn, STARTUP_TASK_ID };
