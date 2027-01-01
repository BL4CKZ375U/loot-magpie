// Issue tracker: turns tracker.json on the `tracker` branch into GitHub issues, labels and
// milestones. Runs on GitHub after a push to that branch (.github/workflows/tracker.yml there),
// with the workflow's own token, so nobody needs a token on their computer.
// `node tools/issue.mjs` writes the entries.
//
// Each issue carries a hidden marker with its entry's id and a fingerprint of the entry. An issue
// is only changed when its entry changed, so edits made on GitHub stay. "Fixes #12" in a commit
// closes an issue as usual.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { github } from './api.mjs';
import { pathToFileURL } from 'node:url';

const BOT = 'github-actions[bot]';
const MARKER = /<!-- tracker: ([a-z0-9-]{1,80}) ([0-9a-f]{8}) -->\s*$/;

export const fingerprint = (entry) => createHash('sha256').update(JSON.stringify(entry)).digest('hex').slice(0, 8);
export const bodyOf = (entry, print = fingerprint(entry)) => `${entry.body}\n\n<!-- tracker: ${entry.id} ${print} -->`;
/** On an issue that still has to be closed: a run that stops in between is finished by the next one. */
const UNFINISHED = '00000000';

/** The entry an issue was made from, or null. Anyone can write a marker, so only the bot's own count. */
export function parseMarker(issue) {
  if (issue.user?.login !== BOT || issue.pull_request) return null;
  const m = String(issue.body ?? '').match(MARKER);
  return m && { id: m[1], print: m[2] };
}

/** What is wrong with the tracker file, as a list of messages. */
export function problems({ labels, milestones, issues }) {
  const found = [];
  const ids = new Set();
  for (const e of issues) {
    if (!/^[a-z0-9-]{1,80}$/.test(e.id)) found.push(`${e.id}: not a valid id`);
    if (ids.has(e.id)) found.push(`${e.id}: used twice`);
    ids.add(e.id);
    if (!e.title || e.title.length > 120) found.push(`${e.id}: the title is missing or too long`);
    if (!e.body) found.push(`${e.id}: no text`);
    if (!e.labels?.length) found.push(`${e.id}: no labels`);
    for (const l of e.labels || []) if (!labels[l]) found.push(`${e.id}: unknown label "${l}"`);
    if (e.milestone && !milestones[e.milestone]) found.push(`${e.id}: unknown milestone "${e.milestone}"`);
  }
  return found;
}

/** Which entries have no issue yet, and which issues differ from their entry. */
export function plan(entries, existing) {
  const byId = new Map();
  for (const issue of existing) {
    const m = parseMarker(issue);
    if (m) byId.set(m.id, { number: issue.number, state: issue.state, print: m.print });
  }
  return {
    create: entries.filter((e) => !byId.has(e.id)),
    update: entries.filter((e) => byId.has(e.id) && byId.get(e.id).print !== fingerprint(e)).map((e) => ({ entry: e, ...byId.get(e.id) })),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function all(rest, path) {
  const found = [];
  for (let page = 1; ; page++) {
    const part = await rest('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    found.push(...part);
    if (part.length < 100) return found;
  }
}

export async function sync(tracker, { rest }, wait = sleep) {
  const wrong = problems(tracker);
  if (wrong.length) throw new Error(`tracker.json:\n${wrong.join('\n')}`);

  const labels = new Map((await all(rest, '/labels')).map((l) => [l.name, l]));
  for (const [name, { color, description }] of Object.entries(tracker.labels)) {
    const have = labels.get(name);
    if (!have) await rest('POST', '/labels', { name, color, description });
    else if (have.color !== color || have.description !== description) await rest('PATCH', `/labels/${encodeURIComponent(name)}`, { color, description });
  }

  const milestones = new Map((await all(rest, '/milestones?state=all')).map((m) => [m.title, m]));
  for (const [title, { state, description }] of Object.entries(tracker.milestones)) {
    const have = milestones.get(title);
    if (!have) milestones.set(title, await rest('POST', '/milestones', { title, state, description }));
    else if (have.state !== state || have.description !== description) await rest('PATCH', `/milestones/${have.number}`, { state, description });
  }
  const milestone = (e) => (e.milestone ? milestones.get(e.milestone).number : null);

  const { create, update } = plan(tracker.issues, await all(rest, '/issues?state=all'));
  for (const e of create) {
    const ends = e.done || e.reason;
    const made = await rest('POST', '/issues', { title: e.title, body: ends ? bodyOf(e, UNFINISHED) : bodyOf(e), labels: e.labels, milestone: milestone(e) });
    if (ends) await finish(rest, made.number, e);
    console.log(`${ends ? 'Recorded' : 'Opened'} #${made.number}: ${e.title}`);
    await wait(2000); // GitHub asks for a second or more between new issues
  }
  for (const { entry: e, number, state } of update) {
    const ends = state === 'open' && (e.done || e.reason);
    await rest('PATCH', `/issues/${number}`, { title: e.title, body: ends ? bodyOf(e, UNFINISHED) : bodyOf(e), labels: e.labels, milestone: milestone(e) });
    if (ends) await finish(rest, number, e);
    console.log(`Updated #${number}: ${e.title}`);
    await wait(1000);
  }
  console.log(`${create.length} created, ${update.length} updated, ${tracker.issues.length} in the tracker.`);
}

/** Closes work from before the tracker (`done`), or an idea that was refused (`reason`, as a comment). */
async function finish(rest, number, entry) {
  if (entry.reason) await rest('POST', `/issues/${number}/comments`, { body: entry.reason });
  await rest('PATCH', `/issues/${number}`, { body: bodyOf(entry), state: 'closed', state_reason: entry.reason ? 'not_planned' : 'completed' });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await sync(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), github).catch((e) => {
    console.log(`::error::${e.message.replaceAll('\n', '%0A')}`); // shown on the run's page, also signed out
    process.exitCode = 1;
  });
}
