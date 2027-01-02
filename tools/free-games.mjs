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
  steamIncludeDlc: true, // in a part of their own on the page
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
const kindOf = (i) => (i.status === 'upcoming' ? 'Coming up' : i.type === 'dlc' ? 'Add-on' : i.kind === 'weekly' ? 'Free this week' : i.kind === 'sale' || /100% off/i.test(i.note || '') ? '100% off' : i.kind === 'addon' || i.type === 'dlc' ? 'Add-on' : 'Free');
// Notes that only repeat what the card says anyway.
// The page is in English, and some STOVE games only have a Korean text.
const aboutOf = (i) => (i.store === 'other' || /^gog giveaway$/i.test(i.description || '') || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(i.description || '') ? '' : String(i.description || '').trim().slice(0, 140));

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

/** Games whose time is up, for a week: from the list before this one, newest first. */
export function endedGames(old, stores, now = Date.now()) {
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const listed = new Set(Object.values(stores).flatMap((s) => s.games.map((g) => plain(g.title))));
  const gone = Object.entries(old?.stores || {}).flatMap(([store, { games }]) => games.filter((g) => !g.from).map((g) => ({ title: g.title, url: g.url, until: g.until, store })));
  const seen = new Set();
  return [...gone, ...(old?.ended || [])]
    .filter((g) => g.until && Date.parse(g.until) <= now && now - Date.parse(g.until) < WEEK && safeLink(g.url) && !listed.has(plain(g.title)))
    .sort((a, b) => Date.parse(b.until) - Date.parse(a.until))
    .filter((g) => !seen.has(plain(g.title)) && seen.add(plain(g.title)))
    .slice(0, 24);
}

/** A game GamerPower has and a store's own list, too, is shown once: there, with GamerPower's price. */
export function onlyOnce(stores) {
  const own = new Map(Object.entries(stores).filter(([s]) => s !== 'other').flatMap(([, { games }]) => games.map((g) => [plain(g.title), g])));
  if (!stores.other) return;
  stores.other.games = stores.other.games.filter((g) => {
    const same = !isPhone(g) && own.get(plain(g.title));
    if (same) same.worth ||= g.worth;
    return !same;
  });
}
/** Epic's free games for phones come from GamerPower, among the other stores. */
export const isPhone = (g) => /android|\bios\b/i.test(g.where || '');

// The tags worth filtering by, out of Steam's hundreds.
const GENRES = { 19: 'Action', 21: 'Adventure', 597: 'Casual', 599: 'Simulation', 9: 'Strategy', 122: 'RPG', 1664: 'Puzzle', 1667: 'Horror', 1625: 'Platformer', 1774: 'Shooter', 699: 'Racing', 701: 'Sports', 1743: 'Fighting', 1662: 'Survival', 1716: 'Roguelike', 3799: 'Visual Novel', 1698: 'Point & Click', 1685: 'Co-op', 3859: 'Multiplayer', 1742: 'Story Rich' };
const MIN_REVIEWS = 10;

/**
 * The game on Steam with exactly this title. Small games on itch.io often share their names, so
 * there the developer has to fit, too.
 * @param {any} game @param {any[]} found Steam's search results with their `developers`.
 */
export function sameOnSteam(game, found) {
  const same = found.filter((f) => plain(f.name) === plain(game.title));
  const author = /^https:\/\/([\w-]+)\.itch\.io\//.exec(game.url)?.[1];
  if (!author) return same.length === 1 && !/itch/i.test(game.where || '') ? same[0] : null;
  const a = plain(author);
  return same.find((f) => (f.developers || []).some((d) => {
    const dev = plain(d);
    return dev.length > 3 && a.length > 3 && (dev.includes(a) || a.includes(dev));
  })) || null;
}

const steamJson = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`Steam ${r.status}`);
  return r.json();
};
/** Steam's entries for many apps, 50 in a request. */
async function steamItems(ids) {
  const all = new Map();
  for (let n = 0; n < ids.length; n += 50) {
    const ask = { ids: ids.slice(n, n + 50).map((appid) => ({ appid })), context: { language: 'english', country_code: 'US' }, data_request: { include_basic_info: true, include_reviews: true, include_tag_count: 20 } };
    const { response } = await steamJson(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(ask))}`);
    for (const i of response?.store_items || []) all.set(i.appid, i);
  }
  return all;
}
/** Adds what Steam's players think of a game, its genres, and the game an add-on needs. */
async function steamFacts(games, before) {
  const known = new Map(before.filter((g) => g.appid).map((g) => [g.key, g.appid]));
  const maybe = new Map();
  const queue = games.filter((g) => {
    g.appid = Number(/^steam:(\d+)$/.exec(g.key)?.[1]) || known.get(g.key);
    return !g.appid;
  });
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let g = queue.shift(); g; g = queue.shift()) {
      const { items = [] } = await steamJson(`https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=${encodeURIComponent(g.title)}`).catch(() => ({}));
      maybe.set(g, items.filter((i) => i.type === 'app' && plain(i.name) === plain(g.title)));
    }
  }));
  const info = await steamItems([...new Set([...games.map((g) => g.appid).filter(Boolean), ...[...maybe.values()].flat().map((i) => i.id)])]);
  for (const [g, found] of maybe) g.appid = sameOnSteam(g, found.map((i) => ({ ...i, developers: info.get(i.id)?.basic_info?.developers?.map((d) => d.name) })))?.id;
  const parents = await steamItems([...new Set(games.filter((g) => g.kind === 'Add-on').map((g) => info.get(g.appid)?.related_items?.parent_appid).filter(Boolean))]);
  for (const g of games) {
    const i = info.get(g.appid);
    if (!i) {
      delete g.appid;
      continue;
    }
    const r = i.reviews?.summary_filtered;
    if (r?.review_count >= MIN_REVIEWS) Object.assign(g, { liked: r.percent_positive, votes: r.review_count });
    const genres = (i.tagids || []).map((t) => GENRES[t]).filter(Boolean).slice(0, 4);
    if (genres.length) g.genres = genres;
    const needs = parents.get(i.related_items?.parent_appid)?.name;
    if (g.kind === 'Add-on' && needs) g.needs = decode(needs);
  }
}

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

/**
 * egdata.app tracks Epic's store and answers servers, with a free key. Not used for the page yet:
 * this prints what it says about Epic's free games, to compare with the list. Public data only.
 */
async function compareEgdata(listed) {
  const key = process.env.EGDATA_API_KEY?.trim();
  if (!key) return;
  const ask = async (what) => {
    const r = await fetch(`https://api.egdata.app/v1/${what}`, { headers: { 'X-API-Key': key }, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    const answer = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${what.split('?')[0]}: ${r.status} ${String(answer?.code || answer?.title || '').slice(0, 80)}`);
    return Object.values(answer?.data || {});
  };
  const say = (o) => JSON.stringify(o, (k, v) => (['longDescription', 'description', 'items', 'tags', 'seller', 'keyImages', 'customAttributes'].includes(k) ? undefined : v)).slice(0, 1500);
  for (const what of ['free-games?country=US', 'search?country=US&onSale=true&priceMax=0&fields=full&limit=50']) {
    try {
      const offers = await ask(what);
      console.log(`egdata ${what}: ${offers.length}`);
      for (const o of offers) console.log(`  ${listed.some((g) => plain(g.title) === plain(o.title || '')) ? 'listed' : 'NOT LISTED'}: ${o.title} (${o.offerType})`);
      for (const o of offers.slice(0, 3)) console.log(`  e.g. ${say(o)}`);
    } catch (e) {
      console.log(`egdata: ${e.message}`);
    }
  }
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
  onlyOnce(stores);
  await compareEgdata(stores.epic.games);
  const total = Object.values(stores).reduce((n, s) => n + s.games.length, 0);
  if (!total) throw new Error('No free games from any store: not publishing an empty list');
  const games = Object.values(stores).flatMap((s) => s.games);
  // Nice to have: without Steam's answer the cards only say less.
  await steamFacts(games, Object.values(old?.stores || {}).flatMap((s) => s.games)).catch((e) => console.log(`no reviews or genres: ${e.message}`));
  const list = { updated: new Date().toISOString(), ended: endedGames(old, stores), stores: Object.fromEntries(LISTED.map((s) => [s, stores[s]])) };
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  await pictures(games, path.join(root, '.free-games-img'));
  fs.writeFileSync(path.join(root, '.free-games.json'), JSON.stringify(list));
  console.log(`${total} games: ${LISTED.map((s) => `${s} ${stores[s].games.length}`).join(', ')}; ${games.filter((g) => g.genres).length} with Steam's genres, ${list.ended.length} ended`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
