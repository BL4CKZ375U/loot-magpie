// The workflows on GitHub: nothing is published before every check has passed, and the four parts
// of the browser tests cover every test exactly once.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers.cjs');

const read = (name) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', name), 'utf8').replace(/\r\n/g, '\n');
const job = (flow, name) => {
  const text = flow.slice(flow.indexOf('\njobs:\n')).match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(text, `a job named ${name}`);
  return text;
};
const list = (part) =>
  execFileSync(process.execPath, [path.join(__dirname, 'run.cjs'), '--list'], { encoding: 'utf8', env: { ...process.env, FGC_TEST_PART: part } }).trim().split('\n');

const checks = read('checks.yml');
const parts = job(checks, 'browser').match(/part: \[([\d, ]+)\]/)[1].split(',').map(Number);
assert.match(checks, new RegExp(`FGC_TEST_PART: \\$\\{\\{ matrix\\.part \\}\\}/${parts.length}\\n`), 'as many parts as machines');
const dealt = parts.flatMap((p) => list(`${p}/${parts.length}`));
assert.deepEqual([...dealt].sort(), list('1/1').sort(), 'every test in exactly one part');
assert.ok(dealt.length > 100 && dealt.includes('security') && dealt.includes('languages'));

assert.match(read('ci.yml'), /uses: \.\/\.github\/workflows\/checks\.yml/);
const release = read('release.yml');
assert.match(job(release, 'version'), /node tools\/release-proof\.mjs/, 'the proof of a real claim comes first');
assert.match(job(release, 'checks'), /needs: version\n[\s\S]*checks\.yml/);
assert.match(job(release, 'build'), /needs: \[version, checks\][\s\S]*gh release create/, 'published only after every check');
for (const store of ['chrome-web-store', 'firefox-add-ons', 'edge-add-ons']) {
  assert.match(job(release, store), /needs: build\n\s+if: needs\.build\.outputs\.prerelease == 'false'/, `${store}: only final versions, after the checks`);
}
console.log(`workflows: PASS (${dealt.length} browser tests in ${parts.length} parts)`);
