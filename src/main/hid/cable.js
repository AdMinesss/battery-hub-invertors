// A wireless device on its charging cable often shows up under a second identity: its own wired
// product id, with another name, next to its receiver. The receiver then says the device is off, or
// keeps repeating the last level it heard. This says which identities are one device, so its card
// can read the cable and show it charging.
//
// familyOf(device, driverId) -> { key, cable } or null
//   key    identities with the same key are the same kind of device from one maker
//   cable  true: the device on its cable; false: its receiver or dongle; null: can't tell which
//          (both ids are read by the same driver, which doesn't say)
//   companion: true for an id that comes with the receiver itself and is never read
//
// Where it comes from:
//   - the table's "(cable)" entries, paired with their wireless entry by name or by `family`
//   - Razer's names (OpenRazer's "<model> wired", "<model> wireless", "<model> receiver")
//   - the pairs a driver lists (Glorious, CHERRY MX 3.0S, the ATK N9 headsets, the IO Nova SE)
//   - the MCHOSE V9 Turbo+ headset, seen on hardware: dongle 3837:600a (with the radio chip
//     3837:6008 "V9 Turbo"), and the headset on its cable 3837:6009 "MCHOSE V9 Turbo+ HEADSET"
//   - otherwise, for drivers that read one maker's mice or keyboards on both the receiver and the
//     cable: every id of that maker the driver reads (cable unknown). Such an id is only taken for
//     a card when it says it is charging, which a receiver of a device on battery doesn't.
const table = require('./drivers/table');
const razerDevices = require('./drivers/razer-devices');
const { GLORIOUS, GLORIOUS_MODELS } = require('./drivers/sinowealth');

const hex4 = (n) => (n || 0).toString(16).padStart(4, '0');
const idOf = (vendorId, productId) => `${hex4(vendorId)}:${hex4(productId)}`;

const EXPLICIT = new Map([
  ['3837:600a', { key: 'family:MCHOSE V9 Turbo+', cable: false }],
  ['3837:6008', { key: 'family:MCHOSE V9 Turbo+', cable: false, companion: true }],
  ['3837:6009', { key: 'family:MCHOSE V9 Turbo+', cable: true }],
  // CHERRY MX 3.0S Wireless (akko.js): dongle 00ea, cable 00e3
  ['046a:00ea', { key: 'family:CHERRY MX 3.0S Wireless', cable: false }],
  ['046a:00e3', { key: 'family:CHERRY MX 3.0S Wireless', cable: true }],
  // ATK N9 PRO and N9 Ultra (atk-serial.js): dongle, cable
  ['373b:11cb', { key: 'family:ATK N9 PRO', cable: false }],
  ['373b:11ca', { key: 'family:ATK N9 PRO', cable: true }],
  ['373b:1204', { key: 'family:ATK N9 Ultra', cable: false }],
  ['373b:1203', { key: 'family:ATK N9 Ultra', cable: true }],
  // IO Nova SE on its cable (beken.js); its receiver is one of the Xenta ones below
  ['1d57:2015', { key: 'beken:1d57', cable: true }],
  // ASUS ROG OMNI receiver (rog-omni.js); the ASUS mice on their cable name it as their family in table.js
  ['0b05:1ace', { key: 'family:ASUS ROG OMNI receiver', cable: false }],
]);

// Drivers that read one maker's mice or keyboards both on the receiver and on the cable.
const SAME_DRIVER_ON_CABLE = new Set(['kysona', 'compx', 'mchose-mouse', 'sinowealth', 'beken', 'bitmouse', 'yjx',
  'akko', 'cherry', 'rapoo', 'gearhub', 'bytech', 'bloody', 'atkHoltek', 'controllers']);

// "viper ultimate wired" and "viper ultimate wireless" are one mouse; so are "mamba wireless receiver"
// and "mamba wireless wired".
const RAZER_SUFFIX = / (wired|wireless|receiver)( alt)?$/;
const RAZER_RECEIVERS = new Map([[0x00e8, 'naga v3 pro wireless']]); // OpenRazer calls it "naga v3 pro hyperspeed"
function razerFamily(productId) {
  const found = razerDevices.find(([pid]) => pid === productId);
  if (!found) return null;
  const name = RAZER_RECEIVERS.get(productId) || found[2];
  const suffix = RAZER_SUFFIX.exec(name);
  return { key: `razer:${name.replace(RAZER_SUFFIX, '')}`, cable: suffix ? suffix[1] === 'wired' : null };
}

function familyOf(device, driverId) {
  if (!device || typeof device.vendorId !== 'number' || typeof device.productId !== 'number') return null;
  const explicit = EXPLICIT.get(idOf(device.vendorId, device.productId));
  if (explicit) return explicit;
  if (driverId === 'tabled') {
    const entry = table.find(device);
    if (!entry) return null;
    return { key: `family:${entry.family || entry.name.replace(/ \(cable\)$/, '')}`, cable: entry.wired ? true : null };
  }
  if (driverId === 'darmoshark') return { key: 'family:Darmoshark', cable: false };
  if (driverId === 'turtle-beach') return { key: 'family:Turtle Beach Burst II Air', cable: device.productId === 0x5002 };
  if (driverId === 'zowie') return { key: 'family:ZOWIE DW', cable: device.productId === 0x800d }; // EC-DW on its cable
  if (driverId === 'razer') return razerFamily(device.productId);
  if (driverId === 'sinowealth' && device.vendorId === GLORIOUS) {
    const index = GLORIOUS_MODELS.findIndex((pair) => pair.includes(device.productId));
    if (index >= 0) return { key: `glorious:${index}`, cable: GLORIOUS_MODELS[index][0] === device.productId };
  }
  if (SAME_DRIVER_ON_CABLE.has(driverId)) return { key: `${driverId}:${hex4(device.vendorId)}`, cable: null };
  return null;
}

// A card's id is "vendor:product:serial" in decimal for a device it reads directly.
function deviceOfCard(card) {
  const parts = String(card.id || '').split(':');
  if (parts.length !== 3) return null;
  const [vendorId, productId] = parts.map(Number);
  // the product name tells apart table entries that share an id
  return Number.isInteger(vendorId) && Number.isInteger(productId) ? { vendorId, productId, product: card.product || '' } : null;
}

const familyOfCard = (card) => {
  const device = deviceOfCard(card);
  return device ? familyOf(device, card.driverId) : null;
};

// The connected ids that are this card's device on its cable (or may be): same family, not a route
// of any card, and this card the only one of its family, so two devices of one kind are never
// mixed up. live: [{ device, driverId }]. Known cable ids come first.
function cableMembers(card, cards, live) {
  const family = familyOfCard(card);
  if (!family) return [];
  const sameFamily = cards.filter((c) => !c.hidden && (familyOfCard(c) || {}).key === family.key);
  if (sameFamily.length !== 1) return [];
  const claimed = new Set(cards.flatMap((c) => [c.id, ...(c.links || []).map((l) => l.id)]));
  return live
    .filter(({ device }) => device.id !== card.id && !claimed.has(device.id))
    .map(({ device, driverId }) => ({ device, driverId, family: familyOf(device, driverId) }))
    .filter((m) => m.family && m.family.key === family.key && !m.family.companion && m.family.cable !== false)
    .sort((a, b) => Number(b.family.cable === true) - Number(a.family.cable === true));
}

// True for a connected id that belongs to a card as its cable identity (or comes with its receiver),
// so Add device can leave it out.
function belongsToCard(device, driverId, cards) {
  const family = familyOf(device, driverId);
  if (!family || (family.cable !== true && !family.companion)) return false;
  return cards.filter((c) => !c.hidden && (familyOfCard(c) || {}).key === family.key).length === 1;
}

module.exports = { familyOf, familyOfCard, cableMembers, belongsToCard };
