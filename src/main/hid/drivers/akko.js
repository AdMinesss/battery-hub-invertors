// Akko 8K receivers, Telink mice and Wobkey keyboards (38ee:0024, 38ee:000f; issues #226, #9) and other mice on the same platform with
// the 0xFF1C/0x0092 collection (Telink 320f:226f in issue #193 sends the same frames). Read from
// Akko's own web driver (driver.akkogear.com), which asks every 5 seconds:
//
//   output report 4: 04 00 00 1A 06 00 00 00 ...  (64 bytes)
//   input report 4:  04 .. .. 1A .. .. .. .. <percent> <charging>
//
// A level of 0 over the receiver means the mouse is off.
const { exchange, pad } = require('./exchange');

// Eight bytes: hidapi pads a write to the report's real length, and one longer than it fails.
const REQUEST = pad([0x04, 0x00, 0x00, 0x1a, 0x06], 8);
// Wobkey's driver for the Telink mice on the same collection (issues #11, #65, #134, #193) fills in
// bytes 1-2 as the 16-bit sum of the command bytes; Akko's leaves them 0. Telink firmware may want it.
const REQUEST_SUMMED = pad([0x04, 0x20, 0x00, 0x1a, 0x06], 8);
// CHERRY MX 3.0S Wireless (046a:00ea dongle, 00e3 cable) asks the same register with 03 .. 55 and the
// sum filled in (HaloBattery cherry.py, from B1Chat/BatteryWatch, on the dongle).
const CHERRY = 0x046a;
const REQUEST_CHERRY = pad([0x04, 0x72, 0x00, 0x1a, 0x03, 0x00, 0x00, 0x55], 8);
const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff1c && c.usage === 0x92);
// Keyboards on this collection, e.g. the Wobkey Rainy75 on its 320f:5088 dongle ("Wireless Gaming
// Keyboard", issues #65, #363, #407). It answers the plain request with the frame below, values
// tracking its battery, but only in narrow windows: an owner timed them on real hardware with the
// keyboard idle (#407): each window is ~0.2 s wide, they come ~1.2 s apart, about 3 in a row, then
// ~2.7 s of silence (a ~5.2 s cycle). One request per read misses ~90 % of the time, and a 60 s poll
// can stay locked on the silent part forever. So a keyboard read asks in short bursts: up to 12 times
// ~150 ms apart (covers one 1.2 s period), and if all miss, waits out the silent stretch and tries one
// more burst (two bursts cover a whole cycle). It stops at the first answer. Only the plain request
// (the summed variant isn't needed), and its silence says "keyboard", not "mouse".
const BURST = 12;
const BURST_STEP_MS = 150;
const timing = { gapMs: 2600 };
const isKeyboard = (d) => /keyboard|kbd/i.test(d.product || '');

function matches(logicalDevice) {
  return !!channelOf(logicalDevice);
}

function parseReply(f) {
  if (f.length < 10 || f[0] !== 0x04 || f[3] !== 0x1a) return null;
  if (f[8] > 100) return null; // not a level: keep waiting
  if (f[8] === 0) return { offline: true };
  return { capacity: f[8], charging: f[9] === 1 };
}

async function keyboardBursts(channel) {
  for (let round = 0; round < 2; round++) {
    if (round > 0) await new Promise((r) => setTimeout(r, timing.gapMs));
    for (let i = 0; i < BURST; i++) {
      try {
        return await exchange(channel, REQUEST, parseReply, BURST_STEP_MS);
      } catch (e) {
        if (!/^timeout/.test(e.message)) throw e;
      }
    }
  }
  throw new Error('timeout waiting for battery response');
}

async function readBattery(logicalDevice) {
  const channel = channelOf(logicalDevice);
  if (!channel) throw new Error('no command channel');
  const kind = isKeyboard(logicalDevice) ? 'keyboard' : 'mouse';
  let reading;
  try {
    if (kind === 'keyboard') reading = await keyboardBursts(channel);
    else {
      const first = logicalDevice.vendorId === CHERRY ? REQUEST_CHERRY : REQUEST;
      reading = await exchange(channel, first, parseReply, 2000)
        .catch((e) => (/^timeout/.test(e.message) ? exchange(channel, REQUEST_SUMMED, parseReply, 2000) : Promise.reject(e)));
    }
  } catch (e) {
    if (/^timeout/.test(e.message)) throw new Error(`${kind} is not answering`);
    throw e;
  }
  if (reading.offline) throw new Error(`${kind} is off`);
  return reading;
}

module.exports = { id: 'akko', matches, readBattery, parseReply, isKeyboard, timing, BURST, REQUEST, REQUEST_SUMMED, REQUEST_CHERRY };
