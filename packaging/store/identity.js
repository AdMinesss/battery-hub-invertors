// The Microsoft Store identity of Battery Hub. The ONLY place to change it.
// Used by store.config.js (the package) and scripts/build-store.js (the test certificate).
//
// =====================================================================================
//  STORE IDENTITY: paste the three values from Partner Center here.
//  Partner Center > Apps and games > Battery Hub > Product management > Product identity
//  (docs-internal/STORE.md walks through it). Until then these placeholders build a
//  package for testing on this PC only; the Store refuses it.
// =====================================================================================
const IDENTITY = {
  // "Package/Identity/Name", for example 12345YourName.BatteryHub
  identityName: 'PLACEHOLDER.BatteryHub',
  // "Package/Identity/Publisher", for example CN=1A2B3C4D-1234-5678-9ABC-1A2B3C4D5E6F
  publisher: 'CN=00000000-0000-0000-0000-000000000000',
  // "Package/Properties/PublisherDisplayName": the publisher name shown in the Store
  publisherDisplayName: 'Battery Hub',
};
// =====================================================================================

// True while the values above are still the placeholders.
const isPlaceholder = () => IDENTITY.identityName.startsWith('PLACEHOLDER') || /^CN=0{8}-/.test(IDENTITY.publisher);

module.exports = { IDENTITY, isPlaceholder };
