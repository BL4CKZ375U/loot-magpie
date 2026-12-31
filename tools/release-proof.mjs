// No release without proof: a public version may only go out when a real game was claimed on the
// real store, and seen in the library, with exactly the claiming code that is being released.
//
//   npm run release-proof                 is this code proven? (exit code 1: no)
//   npm run release-proof -- record epic --at <commit or tag that was tested> --games "A, B" --browser Chrome
//                                         writes the proof down in docs/live-proof.json
//
// Epic needs a proof for every release, made with the shared code too (background, common.js, …).
// Any other store needs one when its own claiming code changed since the last public version.
// Copies of store pages in the tests don't count: 2.4.0 passed them all and missed real orders.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'docs', 'live-proof.json');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });

/** The files that decide whether a claim works. */
const OWN = {
  epic: ['src/content/epic.js', 'src/stores/epic.js'],
  prime: ['src/content/prime.js'],
  steam: ['src/content/steam.js', 'src/stores/steam.js'],
  gog: ['src/content/gog.js', 'src/stores/gog.js'],
  indiegala: ['src/content/indiegala.js', 'src/stores/indiegala.js'],
  itch: ['src/content/itch.js', 'src/stores/itch.js'],
  fab: ['src/content/fab.js'],
  stove: ['src/content/stove.js', 'src/stores/stove.js'],
};
export const STORES = Object.keys(OWN);
const OWN_FILES = new Set(Object.values(OWN).flat());
/** Everything else that runs in a claim: not the popup, and "Other stores" only lists. */
const isShared = (f) => /^src\/.*\.js$/.test(f) && !OWN_FILES.has(f) && !f.startsWith('src/popup/') && f !== 'src/stores/other.js';

const hash = (texts) => createHash('sha256').update(texts.map((t) => t.replace(/\r\n/g, '\n')).join('\0')).digest('hex').slice(0, 16);

/** The code of every store, and the shared code, as fingerprints; at a commit. */
export function codeAt(ref) {
  const files = git('ls-tree', '-r', '--name-only', ref, 'src').split('\n').filter(Boolean).sort();
  const read = (list) => hash(list.filter((f) => files.includes(f)).map((f) => `${f}\n${git('show', `${ref}:${f}`)}`));
  return { shared: read(files.filter(isShared)), ...Object.fromEntries(STORES.map((s) => [s, read(OWN[s])])) };
}

/**
 * What is still missing before `now` may be released; an empty list means go.
 * `last` is the code of the last public version, `proofs` the content of docs/live-proof.json.
 */
export function missingProof(now, last, proofs) {
  const missing = [];
  for (const store of STORES) {
    if (store !== 'epic' && last && now[store] === last[store]) continue; // unchanged since users have it
    const p = proofs[store];
    if (!p) missing.push(`${store}: no real claim is written down`);
    else if (!p.inLibrary || !p.games?.length) missing.push(`${store}: the claim wasn't seen in the library`);
    else if (p.code !== now[store]) missing.push(`${store}: its claiming code changed after the claim with ${p.version}`);
    else if (store === 'epic' && p.shared !== now.shared) missing.push(`epic: the shared code changed after the claim with ${p.version}`);
  }
  return missing;
}

const proofs = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {});

function main([command, store, ...rest]) {
  const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] || '' : '');
  if (command === 'record') {
    const at = option('--at');
    const games = option('--games').split(',').map((g) => g.trim()).filter(Boolean);
    if (!STORES.includes(store) || !at || !games.length || !option('--browser')) {
      console.log(`Usage: npm run release-proof -- record <${STORES.join('|')}> --at <tested commit> --games "A, B" --browser Chrome [--date YYYY-MM-DD]`);
      return 1;
    }
    const code = codeAt(at);
    const all = proofs();
    all[store] = {
      version: JSON.parse(git('show', `${at}:package.json`)).version,
      date: option('--date') || new Date().toISOString().slice(0, 10),
      browser: option('--browser'),
      games,
      inLibrary: true,
      code: code[store],
      shared: code.shared,
    };
    fs.writeFileSync(FILE, `${JSON.stringify(all, null, 2)}\n`);
    console.log(`Written down for ${store}: ${games.join(', ')} with ${all[store].version}`);
    return 0;
  }
  const { version } = JSON.parse(git('show', 'HEAD:package.json'));
  const finals = git('tag', '--merged', 'HEAD', '--sort=-v:refname').split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t) && t !== `v${version}`);
  const missing = missingProof(codeAt('HEAD'), finals[0] ? codeAt(finals[0]) : null, proofs());
  if (!missing.length) {
    console.log(`Proven: every claiming change since ${finals[0] || 'the start'} claimed a real game.`);
    return 0;
  }
  console.log(`Not proven, so not to be released (compared with ${finals[0] || 'nothing'}):`);
  for (const m of missing) console.log(`  - ${m}`);
  console.log('Claim a real game with this code, see it in the library, then write it down (tools/release-proof.mjs).');
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
