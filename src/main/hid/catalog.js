const HID = require('node-hid');
const RAZER_DEVICES = require('./drivers/razer-devices');

// Some devices give Windows no product name (Razer's Mouse Dock Pro and DeathAdder V3 Pro dongle, #336
// #259). For Razer ids the name comes from the list the Razer driver reads them by.
function fallbackName(info) {
  const razer = info.vendorId === 0x1532 && RAZER_DEVICES.find(([pid]) => pid === info.productId);
  if (!razer) return 'Unknown device';
  return `Razer ${razer[2].replace(/\b\w/g, (c) => c.toUpperCase())}`;
}

// A single physical product shows up as several HID "collections" (interfaces).
// Group them by vendor+product+serial so the rest of the app deals with one
// logical device that has several usage-page "channels" underneath it.
async function listLogicalDevices() {
  const raw = await HID.devicesAsync();
  const groups = new Map();

  for (const info of raw) {
    const key = `${info.vendorId}:${info.productId}:${info.serialNumber || ''}`;
    if (!groups.has(key)) {
      groups.set(key, {
        id: key,
        vendorId: info.vendorId,
        productId: info.productId,
        product: ((info.product || '').trim() || fallbackName(info)).replace(/_/g, ' '),
        manufacturer: info.manufacturer || '',
        serialNumber: info.serialNumber || '',
        channels: [],
      });
    }
    groups.get(key).channels.push({
      path: info.path,
      usagePage: info.usagePage,
      usage: info.usage,
      interface: info.interface,
    });
  }

  return Array.from(groups.values());
}

// Several collections can share a usage page (a mouse has keyboard, mouse and system-control
// collections on page 0x01), so match on usage as well when it's known. Profiles saved before
// usage was recorded fall back to the first collection on the page.
function findChannel(logicalDevice, usagePage, usage) {
  const onPage = logicalDevice.channels.filter((c) => c.usagePage === usagePage);
  return onPage.find((c) => c.usage === usage) || onPage[0];
}

module.exports = { fallbackName, listLogicalDevices, findChannel };
