// Battery protocol for the MCHOSE V9 Turbo+ wireless headset (VID 0x3837 / PID 0x600A).
// Ported from the user's working Python (hidapi) widget.
//
// The headset sends its battery frame on its own whenever the level or its state changes, and it
// answers the same frame when asked the way MCHOSE's own app (M HUB, profile V9_TURBO) asks:
// output report 0x55, 65 01, on the 0xFF90 collection (checked on the user's headset: 55 65 1e 02).
// The Python reader (headset_reader.py) holds the channels open and asks every minute.
//
// Frame layout (M HUB parseBatteryReport):
//   55 65 <level> <state>   state 2 on battery, 3 charging, 4 full, 0x1A asleep or off (level 0)
// Other 55 xx frames (settings, audio mode) are not battery. 3837:6008 is the headset's dock (no
// battery in M HUB); 3837:6009 is the headset on its USB cable.
const VENDOR_ID = 0x3837;
const PRODUCT_ID = 0x600a;
const ASLEEP = 0x1a;

function matches(logicalDevice) {
  return logicalDevice.vendorId === VENDOR_ID && logicalDevice.productId === PRODUCT_ID;
}

// Turn one raw input frame into a reading, or null if it isn't a usable battery frame.
function parseFrame(arr) {
  if (arr.length < 4 || arr[0] !== 0x55 || arr[1] !== 0x65) return null;
  const level = arr[2];
  const status = arr[3];
  if (level === 0 || status === ASLEEP) return null;
  if (status < 2 || status > 4 || level > 100) return null;
  return { capacity: level, charging: status === 3, voltageMv: null, raw: arr };
}

module.exports = { id: 'mchose', eventDriven: true, matches, parseFrame };
