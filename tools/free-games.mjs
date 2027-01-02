// The list for the website's "Free right now" page, made on GitHub before each build of the site
// (.github/workflows/pages.yml) with the extension's own store lookups, without any account.
// Usage: node tools/free-games.mjs   (writes .free-games.json and the pictures in .free-games-img/;
// tools/build-site.mjs reads both). The site shows its own copies of the pictures, so that a
// visitor's browser contacts nobody else.
// A store that can't be read keeps what the published list said about it, without what has ended
// since; with nothing to show at all this fails, so an empty page is never published.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_SETTINGS, STORES, OTHER_PLATFORMS, safeLink } from '../src/shared/constants.js';
import { skipReason, worthOf } from '../src/shared/filters.js';
import { decode } from '../src/stores/http.js';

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

const plain = (title) => String(title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Epic's own 100%-off sales. Its store search, where the extension finds them, asks a server for a
 * browser check. So Epic's answer is read in a real browser now and then and kept in
 * site/epic-sales.json, with exact end times. GamerPower's feed adds sales that started later. It
 * only tells the last day, so those leave the list when that day begins: better gone a few hours
 * early than listed after the end. What it had listed before Epic was read, and Epic hadn't, is over.
 * @param {any[]} feed GamerPower's answer. @param {any[]} items What Epic's weekly list has.
 * @param {{ at: string, games: any[] }} [seen] site/epic-sales.json
 */
export function epicSales(feed, items, seen = { at: '1970-01-01T00:00:00Z', games: [] }) {
  const sales = seen.games
    .filter((g) => !items.some((i) => plain(i.title) === plain(g.title)))
    .map((g) => ({
      key: `epic:${g.slug}`, store: 'epic', title: g.title, url: `https://store.epicgames.com/en-US/p/${g.slug}`, status: 'available',
      endDate: g.until, worth: g.worth, kind: 'sale', image: `${g.image}?w=360&h=203&resize=1&quality=medium`, description: g.about,
    }));
  for (const g of feed) {
    if (!/epic games store/i.test(g?.platforms || '') || /android|\bios\b/i.test(g.platforms) || !/^game$/i.test(g.type || '')) continue;
    if (g.status && !/active/i.test(g.status)) continue;
    const title = decode(g.title || '').replace(/\s*\([^)]*\)\s*giveaway$/i, '').replace(/\s*giveaway$/i, '');
    const url = safeLink(g.open_giveaway_url);
    if (!title || !url) continue;
    const worth = worthOf(parseFloat(String(g.worth || '').replace(/^\$/, '')));
    const same = items.find((i) => plain(i.title) === plain(title));
    if (same) {
      same.worth ||= worth;
      continue;
    }
    if (seen.games.some((s) => plain(s.title) === plain(title))) continue;
    if (Date.parse(`${String(g.published_date).replace(' ', 'T')}Z`) <= Date.parse(seen.at)) continue;
    const end = Date.parse(`${String(g.end_date).slice(0, 10)}T00:00:00Z`);
    sales.push({ key: `epic:gamerpower-${g.id}`, store: 'epic', title, url, status: 'available', endDate: Number.isNaN(end) ? null : new Date(end).toISOString(), worth, kind: 'sale', image: g.thumbnail, via: 'gamerpower' });
  }
  return sales;
}

/** What kind of offer it is, in a word or two. */
const kindOf = (i) => (i.status === 'upcoming' ? 'Coming up' : i.kind === 'weekly' ? 'Free this week' : i.kind === 'sale' || /100% off/i.test(i.note || '') ? '100% off' : i.kind === 'addon' ? 'Add-on' : 'Free');
// Notes that only repeat what the card says anyway.
const aboutOf = (i) => (i.store === 'other' || /^gog giveaway$/i.test(i.description || '') ? '' : String(i.description || '').trim().slice(0, 140));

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
        kind: kindOf(i),
        ...(safeLink(i.image) ? { image: safeLink(i.image) } : {}),
        ...(aboutOf(i) ? { about: aboutOf(i) } : {}),
        ...(i.reviews?.total ? { liked: i.reviews.positive } : {}),
        ...(i.via ? { via: i.via } : {}),
        ...(i.status === 'upcoming' ? { from: i.startDate || null } : {}),
        ...(i.store === 'other' ? { where: String(i.note || '').slice(0, 60) } : {}),
        since: since.get(`${i.key} ${until || ''}`) || new Date(now).toISOString(),
      };
    });
}

/** What the published list said about a store that can't be read now. */
export const leftOver = (old, now = Date.now()) =>
  !old ? [] : old.games.filter((g) => (g.until ? Date.parse(g.until) > now : now - Date.parse(old.at) < KEEP_OLD_MS));

const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const MAX_PICTURE = 600_000;
/** GOG's pictures are over a megabyte; it also has them in the size of a card. */
const smaller = (url) => url.replace(/^(https:\/\/images[\w-]*\.gog-statics\.com\/[0-9a-f]+)\.(png|jpg)$/, '$1_product_card_v2_mobile_slider_639.jpg');

/** Saves every game's picture; one that can't be had is left out, and the card shows the store's name. */
async function pictures(games, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const queue = games.filter((g) => g.image);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let g = queue.shift(); g; g = queue.shift()) {
      delete g.picture;
      try {
        const r = await fetch(smaller(g.image), { signal: AbortSignal.timeout(15_000) });
        const type = TYPES[(r.headers.get('content-type') || '').split(';')[0]];
        const data = Buffer.from(await r.arrayBuffer());
        if (!r.ok || !type || !data.length || data.length > MAX_PICTURE) throw new Error(`${r.status}, ${data.length} bytes`);
        const name = `${createHash('sha256').update(g.image).digest('hex').slice(0, 16)}.${type}`;
        fs.writeFileSync(path.join(dir, name), data);
        g.picture = name;
      } catch (e) {
        console.log(`no picture for ${g.key}: ${e.message}`);
      }
    }
  }));
}

async function main() {
  const { discover } = await import('../src/stores.js');
  const old = await fetch(PUBLISHED, { signal: AbortSignal.timeout(20_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const feed = fetch('https://www.gamerpower.com/api/giveaways?sort-by=date', { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()).then((l) => (Array.isArray(l) ? l : [])).catch(() => null);
  const stores = {};
  await Promise.all(LISTED.map(async (store) => {
    const before = old?.stores?.[store];
    try {
      const { items = [], errors = [], scan } = await discover[store](settings, []);
      if (!items.length && (errors.length || scan)) throw new Error(errors[0] || 'needs a browser');
      let kept = [];
      if (store === 'epic') {
        const list = await feed;
        const seen = JSON.parse(fs.readFileSync(new URL('../site/epic-sales.json', import.meta.url), 'utf8'));
        items.push(...epicSales(list || [], items, seen));
        if (!list) kept = leftOver(before).filter((g) => g.via);
      }
      stores[store] = { at: new Date().toISOString(), games: [...entries(items, before?.games), ...kept] };
    } catch (e) {
      stores[store] = { at: before?.at || new Date(0).toISOString(), games: leftOver(before) };
      console.log(`${STORES[store].name}: not read (${e.message}); ${stores[store].games.length} kept from before`);
    }
  }));
  const total = Object.values(stores).reduce((n, s) => n + s.games.length, 0);
  if (!total) throw new Error('No free games from any store: not publishing an empty list');
  const list = { updated: new Date().toISOString(), stores: Object.fromEntries(LISTED.map((s) => [s, stores[s]])) };
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  await pictures(Object.values(stores).flatMap((s) => s.games), path.join(root, '.free-games-img'));
  fs.writeFileSync(path.join(root, '.free-games.json'), JSON.stringify(list));
  console.log(`${total} games: ${LISTED.map((s) => `${s} ${stores[s].games.length}`).join(', ')}`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
