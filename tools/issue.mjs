// Opens and changes GitHub issues without a token: it writes to tracker.json on the `tracker` branch
// and pushes that; a workflow there does the rest (tools/github/sync-issues.mjs). Needs push access.
//
//   node tools/issue.mjs list [words]           open issues (from GitHub), or those with these words
//   node tools/issue.mjs labels                 the labels and milestones there are
//   node tools/issue.mjs new "Title" --label bug --label "store: epic" [--milestone 2.8.0] --body "Text"
//                                               (or --body-file file.md); prints the issue's number
//   node tools/issue.mjs change <id> [--title …] [--label …] [--milestone …] [--body …]
//   node tools/issue.mjs refuse <id> "Why"      closes it as not planned, with that comment
//   node tools/issue.mjs milestone 2.8.0 open|closed ["Description"]
//
// Done in a commit: write "Fixes #12" in its message, or "Part of #12" when more is to come.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMarker, problems } from './github/sync-issues.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'https://api.github.com/repos/BL4CKZ375U/loot-magpie';
const FILE = 'tracker.json';
const git = (args, { input, env } = {}) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', input, env: { ...process.env, ...env }, maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'pipe'] }).trim();

/** "Epic: it's late!" becomes "epic-it-s-late", with a number when that is taken. */
export function newId(title, taken) {
  const base = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-$/, '') || 'issue';
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(id)) return id;
  }
}

function load() {
  git(['fetch', '-q', 'origin', '+refs/heads/tracker:refs/remotes/origin/tracker']);
  return JSON.parse(git(['show', `origin/tracker:${FILE}`]));
}

/** Commits the changed file on top of origin/tracker and pushes it, without touching the working folder. */
function save(tracker, message) {
  const wrong = problems(tracker);
  if (wrong.length) throw new Error(wrong.join('\n'));
  // The public name on earlier commits, never the one in this computer's git settings.
  const [name, email] = git(['log', '-1', '--format=%an%n%ae', 'origin/tracker']).split('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-tracker-'));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index'), GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
  try {
    const blob = git(['hash-object', '-w', '--stdin'], { input: `${JSON.stringify(tracker, null, 1)}\n` });
    git(['read-tree', 'origin/tracker'], { env });
    git(['update-index', '--cacheinfo', `100644,${blob},${FILE}`], { env });
    const commit = git(['commit-tree', git(['write-tree'], { env }), '-p', 'origin/tracker', '-m', message], { env });
    git(['push', '-q', 'origin', `${commit}:refs/heads/tracker`]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Reads, changes and pushes; once more when someone else pushed in between. */
function edit(change, message) {
  for (let attempt = 1; ; attempt++) {
    const tracker = load();
    const result = change(tracker);
    try {
      save(tracker, message);
      return result;
    } catch (e) {
      if (attempt >= 4 || !/non-fast-forward|fetch first|rejected|lock ref/i.test(String(e.stderr || e.message))) throw e;
    }
  }
}

async function issues(query) {
  const found = [];
  for (let page = 1; page <= 10; page++) {
    const r = await fetch(`${REPO}/issues?per_page=100&page=${page}&${query}`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status}${r.status === 403 ? ' (60 questions an hour without an account)' : ''}`);
    const part = await r.json();
    found.push(...part.filter((i) => !i.pull_request));
    if (part.length < 100) break;
  }
  return found;
}

async function numberOf(id) {
  for (let i = 0; i < 9; i++) {
    await new Promise((r) => setTimeout(r, i ? 12_000 : 20_000));
    const found = (await issues('state=all&sort=created&direction=desc')).find((x) => parseMarker(x)?.id === id);
    if (found) return found.number;
  }
  return null;
}

function read(args) {
  const o = { words: [], labels: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) o.words.push(a);
    else if (a === '--label') o.labels.push(args[++i]);
    else if (a === '--body-file') o.body = fs.readFileSync(args[++i], 'utf8').trim();
    else if (['--title', '--body', '--milestone'].includes(a)) o[a.slice(2)] = args[++i];
    else throw new Error(`Unknown option ${a}`);
  }
  return o;
}

async function main([command, ...args]) {
  const o = read(args);
  const [first, second] = o.words;
  const entry = (t) => t.issues.find((e) => e.id === first) || (() => { throw new Error(`No entry "${first}" in the tracker`); })();
  if (command === 'list') {
    const words = o.words.map((w) => w.toLowerCase());
    for (const i of await issues(words.length ? 'state=all' : 'state=open')) {
      if (words.every((w) => i.title.toLowerCase().includes(w))) {
        console.log([`#${i.number}`, i.state, i.milestone?.title || '-', i.title, i.labels.map((l) => l.name).join(', '), parseMarker(i)?.id || `by ${i.user.login}`].join(' | '));
      }
    }
  } else if (command === 'labels') {
    const t = load();
    console.log(`Labels: ${Object.keys(t.labels).join(' | ')}\nMilestones: ${Object.entries(t.milestones).map(([k, m]) => `${k} (${m.state})`).join(' | ')}`);
  } else if (command === 'new' && first && o.body) {
    const id = edit((t) => {
      const made = { id: newId(first, new Set(t.issues.map((e) => e.id))), title: first, labels: o.labels, ...(o.milestone && { milestone: o.milestone }), body: o.body };
      t.issues.push(made);
      return made.id;
    }, `New: ${first}`);
    const number = await numberOf(id);
    console.log(number ? `#${number} (${id}) https://github.com/BL4CKZ375U/loot-magpie/issues/${number}` : `Sent as ${id}, but GitHub doesn't show it yet. Look at the Issue tracker runs under Actions.`);
    if (!number) process.exitCode = 1;
  } else if (command === 'change' && first) {
    edit((t) => {
      const e = entry(t);
      for (const k of ['title', 'body', 'milestone']) if (o[k]) e[k] = o[k];
      if (o.labels.length) e.labels = o.labels;
    }, `Change: ${first}`);
  } else if (command === 'refuse' && first && second) {
    edit((t) => { entry(t).reason = second; }, `Not planned: ${first}`);
  } else if (command === 'milestone' && first && ['open', 'closed'].includes(second)) {
    edit((t) => { t.milestones[first] = { state: second, description: o.words[2] ?? t.milestones[first]?.description ?? '' }; }, `Milestone ${first}: ${second}`);
  } else {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((e) => { console.error(e.stderr || e.message); process.exitCode = 1; });
}
