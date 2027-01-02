// Runs every mocked end-to-end scenario, then the security checks.
// Usage: npm test [-- <scenario> ...]   (FGC_TEST_JOBS=n to change parallelism; 1 = one at a time)
//        FGC_TEST_PART=2/4 node tests/run.cjs   (one of four parts that cover everything together)
//        node tests/run.cjs --list              (what would run)
// Needs a build first (npm run build) and Playwright's Chromium.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { WORK } = require('./helpers.cjs');

const node = process.execPath;
const e2e = path.join(__dirname, 'e2e.cjs');
const listOnly = process.argv.includes('--list');
const only = process.argv.slice(2).filter((a) => a !== '--list');
const EXTRAS = ['security', 'popup', 'languages', 'upgrade', 'tour'];
const all = execFileSync(node, [e2e, '--list'], { encoding: 'utf8' }).trim().split('\n');
// Every name goes to exactly one part: dealt out in turn, so that a new scenario needs no list.
// The language tests take about a quarter of the time, so their part gets fewer scenarios.
const [part, parts] = (process.env.FGC_TEST_PART || '1/1').split('/').map(Number);
if (!(Number.isInteger(part) && Number.isInteger(parts) && part >= 1 && part <= parts)) throw new Error('FGC_TEST_PART must look like 2/4');
const LANGS_COUNT_AS = 24;
const owner = new Map();
if (parts > 1) {
  const load = Array.from({ length: parts }, (_, i) => (i === 0 ? LANGS_COUNT_AS : 0));
  for (const name of all) {
    const least = load.indexOf(Math.min(...load));
    load[least]++;
    owner.set(name, least + 1);
  }
}
function partOf(name) {
  if (parts === 1) return 1;
  if (name === 'languages') return 1;
  if (EXTRAS.includes(name)) return 2 + (EXTRAS.indexOf(name) % (parts - 1));
  return owner.get(name);
}
const wanted = (name) => (only.length ? only.includes(name) : true) && partOf(name) === part;
const scenarios = all.filter(wanted);
if (listOnly) {
  console.log([...scenarios, ...EXTRAS.filter(wanted)].join('\n'));
  process.exit(0);
}
const jobs = Math.max(1, Number(process.env.FGC_TEST_JOBS) || 3);
const TIMEOUT_MS = 5 * 60_000;
// The log of every failed try is kept here, also when the scenario passes the second time.
const KEPT = path.join(WORK, 'failed');
// Chromium's own messages are part of each log: they can say why a page's process crashed.
const env = { ...process.env, DEBUG: [process.env.DEBUG, 'pw:browser'].filter(Boolean).join() };

function keep(r) {
  fs.mkdirSync(KEPT, { recursive: true });
  const file = path.join(KEPT, `${new Date().toISOString().replace(/[:.]/g, '-')}-${r.name}.log`);
  fs.writeFileSync(file, r.out);
  return file;
}

/** In a few words, why a try failed. */
function reason(r) {
  const page = r.out.match(/CRASHED (.*)/)?.[1];
  if (page || /Error: Target crashed|Service worker restarted/.test(r.out)) return `the browser crashed${page ? ` (${page})` : ''}`;
  if (r.killed) return `no end after ${TIMEOUT_MS / 60_000} minutes`;
  return r.out.includes(`[${r.name}] FAIL`) ? 'a check failed' : 'the test script stopped with an error';
}

// One browser launch at a time: each scenario starts its browser only once the previous
// one has printed "fgc:launched" (or exited). Launching several at once loads the machine
// enough to make timing-dependent results less reproducible.
let launchLock = Promise.resolve();

function run(name, file, args) {
  let release;
  const previous = launchLock;
  launchLock = new Promise((r) => (release = r));
  return previous.then(() => new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(node, [file, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env });
    let out = '';
    const launchTimer = setTimeout(release, 30_000);
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('fgc:launched')) setTimeout(release, 1000);
    });
    child.stderr.on('data', (d) => (out += d));
    let killed = false;
    const timer = setTimeout(() => { killed = true; child.kill('SIGKILL'); }, TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(launchTimer);
      release();
      const secs = Math.round((Date.now() - started) / 1000);
      resolve({ name, ok: code === 0, secs, out, killed });
    });
  }));
}

(async () => {
  const results = [];
  const queue = [...scenarios];
  const worker = async () => {
    while (queue.length) {
      const name = queue.shift();
      const r = await run(name, e2e, [name]);
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${name.padEnd(14)} ${String(r.secs).padStart(3)} s`);
      // Always shown, so a scenario that then passes alone still leaves its evidence.
      if (!r.ok) r.file = keep(r);
      if (!r.ok) console.log(`\n===== first run of ${name} (failed) =====\n${r.out}\n===== end of ${name} =====\n`);
      results.push(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, scenarios.length) }, worker));

  // Safety net for timing under load: a scenario that failed while others ran gets one
  // more run, alone. It only counts as passed if that run passes, and the summary names
  // it, so a flaky scenario is never hidden. (The flakiness seen while building this
  // runner was a real bug, a claim tab left blank; see CHANGELOG 2.0.0-rc.14.)
  const retried = [];
  if (jobs > 1) {
    for (const r of results.filter((x) => !x.ok)) {
      let again = await run(r.name, e2e, [r.name]);
      if (!again.ok) keep(again);
      console.log(`${again.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(14)} ${String(again.secs).padStart(3)} s  (run again, alone)`);
      // Chromium itself crashing ("Target crashed", thrown inside Playwright) says nothing
      // about the extension: one more try, only for that. A failed check still fails.
      if (!again.ok && /Error: Target crashed/.test(again.out)) {
        again = await run(r.name, e2e, [r.name]);
        if (!again.ok) keep(again);
        console.log(`${again.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(14)} ${String(again.secs).padStart(3)} s  (browser crashed; run once more)`);
      }
      if (again.ok) retried.push(r);
      results[results.indexOf(r)] = again;
    }
  }

  for (const extra of EXTRAS.filter(wanted)) {
    const r = await run(extra, path.join(__dirname, `${extra}.cjs`), []);
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${extra.padEnd(14)} ${String(r.secs).padStart(3)} s`);
    if (!r.ok || process.env.FGC_TEST_VERBOSE) console.log(r.out);
    results.push(r);
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of failed) console.log(`\n----- ${r.name} -----\n${r.out}`);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (retried.length) {
    console.log(`passed only when run again alone: ${retried.map((r) => r.name).join(', ')}`);
    for (const r of retried) console.log(`  ${r.name}, first try: ${reason(r)}; log: ${r.file}`);
  }
  process.exit(failed.length ? 1 : 0);
})();
