// What's on from the start, and what the update to 2.8.0 changes for people who had the old start values.
const assert = require('node:assert/strict');

(async () => {
  const { DEFAULT_SETTINGS, adoptNewDefaults, sanitizeSettings } = await import('../src/shared/constants.js');
  const all = { aga: true, epic: true, gog: true, microsoft: true, legacy: true };
  const old = { aga: true, epic: false, gog: false, microsoft: false, legacy: false };
  const update = (stores, more = {}) => adoptNewDefaults(sanitizeSettings({ stores, primeDestinations: old, indiegalaWheel: false, ...more }));

  // A new install: both stores are off, and everything in them is on.
  const fresh = sanitizeSettings(undefined);
  assert.deepEqual(fresh.primeDestinations, all);
  assert.equal(fresh.indiegalaWheel, true);
  assert.equal(fresh.primeRedeemGog, false);
  assert.ok(!fresh.stores.prime && !fresh.stores.indiegala && !fresh.autoClaim);

  // Fab's licence: Personal, and only a licence that exists.
  assert.equal(fresh.fabLicence, 'personal');
  assert.equal(sanitizeSettings({ fabLicence: 'professional' }).fabLicence, 'professional');
  for (const fabLicence of ['toString', 'Professional', '', true, null]) assert.equal(sanitizeSettings({ fabLicence }).fabLicence, 'personal');

  // Never switched on: the new start values.
  assert.deepEqual(update({}).primeDestinations, all);
  assert.equal(update({}).indiegalaWheel, true);

  // In use, or changed by the user: kept.
  assert.deepEqual(update({ prime: true }).primeDestinations, old);
  assert.equal(update({ indiegala: true }).indiegalaWheel, false);
  assert.deepEqual(update({}, { primeDestinations: { ...old, gog: true } }).primeDestinations, { ...old, gog: true });
  assert.deepEqual(update({}, { primeDestinations: { ...old, aga: false } }).primeDestinations, { ...old, aga: false });

  // Nothing else moves, and the defaults themselves aren't touched.
  assert.deepEqual(update({ steam: true }, { interval: 'daily' }), sanitizeSettings({ stores: { steam: true }, interval: 'daily' }));
  assert.notEqual(update({}).primeDestinations, DEFAULT_SETTINGS.primeDestinations);

  console.log('Defaults: PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
