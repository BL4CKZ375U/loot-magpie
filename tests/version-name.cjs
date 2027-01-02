// The name of a build (tools/version-name.mjs): a release keeps its plain version, every other
// build names its commit. Also checks the build in dist/, so a release can't go out with the addition.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, WORK } = require('./helpers.cjs');

(async () => {
  const { versionName } = await import('../tools/version-name.mjs');
  const repo = fs.mkdtempSync(path.join(WORK, 'version-name-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  try {
    git('init', '-q');
    write('src/a.js', 'one');
    git('add', '.');
    git('commit', '-qm', 'one');
    const first = git('rev-parse', '--short=7', 'HEAD');
    assert.equal(versionName('1.2.3', repo), `1.2.3 (${first})`, 'no tag yet');
    git('tag', 'v1.2.30');
    assert.equal(versionName('1.2.3', repo), `1.2.3 (${first})`, "another version's tag");
    git('tag', '-a', 'v1.2.3', '-m', 'release');
    assert.equal(versionName('1.2.3', repo), '1.2.3', "the version's own commit");
    write('notes.txt', 'not part of a build');
    assert.equal(versionName('1.2.3', repo), '1.2.3', 'a file outside the build');
    write('src/b.js', 'new');
    assert.equal(versionName('1.2.3', repo), `1.2.3 (${first}, changed)`, 'an uncommitted change');
    git('add', '.');
    git('commit', '-qm', 'two');
    assert.equal(versionName('1.2.3', repo), `1.2.3 (${git('rev-parse', '--short=7', 'HEAD')})`, 'a commit after the release');
    write('unpacked/src/a.js', 'old');
    assert.equal(versionName('1.2.3', path.join(repo, 'unpacked')), '1.2.3', 'sources inside another repo');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }

  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const manifest = (browser) => JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', browser, 'manifest.json'), 'utf8'));
  assert.equal(manifest('chrome').version_name, versionName(version, ROOT), 'dist/chrome has the right name (is the build current?)');
  assert.ok(!('version_name' in manifest('firefox')), 'Firefox has no version_name');

  // A language test build: marked in its name, in a folder of its own, and dist/ stays as it is.
  const lang = (browser, dir) => /EPIC_TEST_LANG = '(.*)'/.exec(fs.readFileSync(path.join(dir, browser, 'shared', 'constants.js'), 'utf8'))[1];
  for (const b of ['chrome', 'firefox']) assert.equal(lang(b, path.join(ROOT, 'dist')), '', `dist/${b} is no language test build`);
  const out = fs.mkdtempSync(path.join(WORK, 'lang-build-'));
  const build = (...args) => execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build.mjs'), ...args], { stdio: 'pipe' });
  try {
    build('--out', out, '--epic-lang', 'ar-AR');
    assert.equal(lang('chrome', out), 'ar-AR');
    assert.match(JSON.parse(fs.readFileSync(path.join(out, 'chrome', 'manifest.json'), 'utf8')).version_name, /Epic in ar-AR, test only$/);
    assert.throws(() => build('--out', out, '--epic-lang', "x';alert(1)//"));
    assert.throws(() => build('--out', path.join(ROOT, 'dist'), '--epic-lang', 'th'));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
  console.log(`version-name: PASS (${manifest('chrome').version_name})`);
})().catch((e) => {
  console.error('version-name: FAIL', e.message);
  process.exit(1);
});
