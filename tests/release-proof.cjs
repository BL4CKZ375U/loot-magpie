// The rule that nothing is released without a real claim made with the same code.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const { missingProof, STORES } = await import('../tools/release-proof.mjs');
  const code = (extra = {}) => ({ shared: 's1', ...Object.fromEntries(STORES.map((s) => [s, `${s}1`])), ...extra });
  const claim = (store, extra = {}) => ({ version: '1.0.0-rc.1', games: ['A game'], inLibrary: true, code: `${store}1`, shared: 's1', ...extra });

  assert.deepEqual(missingProof(code(), code(), { epic: claim('epic') }), [], 'nothing changed, Epic proven');
  assert.equal(missingProof(code(), code(), {}).length, 1, 'Epic always needs a claim');
  assert.match(missingProof(code({ epic: 'epic2' }), code(), { epic: claim('epic') })[0], /epic: its claiming code changed/);
  assert.match(missingProof(code({ shared: 's2' }), code(), { epic: claim('epic') })[0], /shared code changed/);
  assert.match(missingProof(code({ fab: 'fab2' }), code(), { epic: claim('epic') })[0], /fab: no real claim/);
  assert.match(missingProof(code({ fab: 'fab2' }), code(), { epic: claim('epic'), fab: claim('fab') })[0], /fab: its claiming code changed/);
  assert.deepEqual(missingProof(code({ fab: 'fab2' }), code(), { epic: claim('epic'), fab: claim('fab', { code: 'fab2' }) }), []);
  assert.match(missingProof(code(), code(), { epic: claim('epic', { inLibrary: false }) })[0], /library/);
  assert.match(missingProof(code(), code(), { epic: claim('epic', { games: [] }) })[0], /library/);
  assert.equal(missingProof(code(), null, {}).length, STORES.length, 'a first release needs all of them');

  // The release can't go around it: the check comes before the GitHub release and both stores.
  const flow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
  const at = flow.indexOf('node tools/release-proof.mjs');
  assert.ok(at > 0 && at < flow.indexOf('gh release create'), 'the release workflow checks the proof first');
  console.log('release-proof: PASS');
})().catch((e) => {
  console.error('release-proof: FAIL', e.message);
  process.exit(1);
});
