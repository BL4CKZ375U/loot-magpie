// The list for the website's "Free right now" page, made on GitHub before each build of the site
// (.github/workflows/pages.yml) with the extension's own store lookups, without any account.
// Usage: node tools/free-games.mjs   (writes .free-games.json; tools/build-site.mjs reads it)
// A store that can't be read keeps what the published list said about it, without what has ended
// since; with nothing to show at all this fails, so an empty page is never published.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_SETTINGS, STORES, OTHER_PLATFORMS, safeLink } from '../src/shared/constants.js';
import { skipReason } from '../src/shared/filters.js';

const PUBLISHED = 'https://bl4ckz375u.github.io/loot-magpie/free-games.json';
// Prime Gaming needs a membership and Fab a real browser, so neither is on the list.
export const LISTED = ['epic', 'steam', 'gog', 'itch', 'stove', 'indiegala', 'other'];
const KEEP_OLD_MS = 3 * 24 * 60 * 60 * 1000; // an entry without an end date, when its store can't be read

const settings = {
  ...DEFAULT_SETTINGS,
  epicSales: true,
  steamIncludeDlc: false,
  steamSkipMature: true,
  stoveSkipAdult: true,
  skipAdult: true,
  stores: Object.fromEntries(Object.keys(DEFAULT_SETTINGS.stores).map((k) => [k, LISTED.includes(k)])),
  otherPlatforms: Object.fromEntries(Object.keys(OTHER_PLATFORMS).map((k) => [k, k !== 'itchio'])),
};

/** One store's part of the list, from what its lookup returned. */
export function entries(items, before = [], now = Date.now()) {
  const since = new Map(before.map((g) => [`${g.key} ${g.until || ''}`, g.since]));
  return items
    .filter((i) => ['available', 'manual', 'upcoming'].includes(i.status) && safeLink(i.url) && !skipReason(i, settings))
    .filter((i) => !i.endDate || Date.parse(i.endDate) > now)
    .map((i) => {
      const until = i.endDate || null;
      return {
        key: i.key,
        title: String(i.title).slice(0, 120),
        url: safeLink(i.url),
        until,
        worth: i.worth || null,
        ...(i.status === 'upcoming' ? { from: i.startDate || null } : {}),
        ...(i.store === 'other' ? { where: String(i.note || '').slice(0, 60) } : {}),
        since: since.get(`${i.key} ${until || ''}`) || new Date(now).toISOString(),
      };
    });
}

/** What the published list said about a store that can't be read now. */
export const leftOver = (old, now = Date.now()) =>
  !old ? [] : old.games.filter((g) => (g.until ? Date.parse(g.until) > now : now - Date.parse(old.at) < KEEP_OLD_MS));

async function main() {
  const { discover } = await import('../src/stores.js');
  const old = await fetch(PUBLISHED, { signal: AbortSignal.timeout(20_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const stores = {};
  await Promise.all(LISTED.map(async (store) => {
    const before = old?.stores?.[store];
    try {
      const { items = [], errors = [], scan } = await discover[store](settings, []);
      if (!items.length && (errors.length || scan)) throw new Error(errors[0] || 'needs a browser');
      stores[store] = { at: new Date().toISOString(), games: entries(items, before?.games) };
    } catch (e) {
      stores[store] = { at: before?.at || new Date(0).toISOString(), games: leftOver(before) };
      console.log(`${STORES[store].name}: not read (${e.message}); ${stores[store].games.length} kept from before`);
    }
  }));
  const total = Object.values(stores).reduce((n, s) => n + s.games.length, 0);
  if (!total) throw new Error('No free games from any store: not publishing an empty list');
  const list = { updated: new Date().toISOString(), stores: Object.fromEntries(LISTED.map((s) => [s, stores[s]])) };
  fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.free-games.json'), JSON.stringify(list));
  console.log(`${total} games: ${LISTED.map((s) => `${s} ${stores[s].games.length}`).join(', ')}`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
