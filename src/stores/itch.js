// itch.io: paid games that are 100% off for a while. Reads public pages on itch.io itself,
// without cookies; creators' own sites (<creator>.itch.io) are only opened in a claim tab.
// How the pages work: docs/research/itch-io.md
import { fetchText } from './http.js';
import { ratingOf, worthOf } from '../shared/filters.js';

const SALES_URL = 'https://itch.io/sales?min_discount=90'; // 100 isn't accepted
// Sale seasons list hundreds of games: be modest with requests. End dates already known
// from the last check are kept, so each check looks up a few more.
const MAX_PAGES = 3;
const MAX_SALE_LOOKUPS = 15;

const decode = (s = '') =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&') // last, so "&amp;lt;" stays the text "&lt;"
    .replace(/\s+/g, ' ')
    .trim();

const attr = (tag, name) => decode(tag.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'))?.[1] ?? '');

// "$0", "0€" and "$0.00" are zero. An empty price is not: that's how a "name your own price" game looks.
const isZeroPrice = (s) => /\d/.test(s) && !/[1-9]/.test(s);

/** A game page: https://<creator>.itch.io/<game>, and nothing else. */
export function isItchGameUrl(url) {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      /^[a-z0-9_-]+\.itch\.io$/.test(u.hostname) && u.hostname !== 'www.itch.io' &&
      /^\/[^/]+\/?$/.test(u.pathname)
    );
  } catch {
    return false;
  }
}

/**
 * Games (not asset packs, tools or books) with a normal price above 0 that are 100% off now.
 * @param {string} html
 */
export function parseItchSales(html) {
  const items = [];
  const seen = new Set();
  for (const cell of html.split(/<div(?=[^>]*\sclass="game_cell[ "])/).slice(1)) {
    const id = attr(cell.slice(0, cell.indexOf('>')), 'data-game_id');
    const titleTag = cell.match(/<a\b[^>]*class="title game_link"[^>]*>/)?.[0] || '';
    const title = decode(cell.match(/<a\b[^>]*class="title game_link"[^>]*>([\s\S]*?)<\/a>/)?.[1]);
    const url = attr(titleTag, 'href');
    const priceTag = cell.match(/<a\b[^>]*class="price_tag[^"]*\bsale\b[^"]*"[^>]*>/)?.[0] || '';
    const price = decode(cell.match(/class="price_value">([^<]*)</)?.[1]);
    const rate = decode(cell.match(/class="sale_tag">([^<]*)</)?.[1]);
    const salePath = attr(priceTag, 'href');
    const saleId = salePath.match(/^\/s\/(\d+)\/[\w-]+$/)?.[1];
    if (!/^\d+$/.test(id) || !title || !saleId || !isItchGameUrl(url)) continue;
    if (rate !== '-100%' || !isZeroPrice(price)) continue;
    // "Pay $0 or more for this game" / "... for this asset pack". Without that text, a genre means a game.
    const kind = attr(priceTag, 'title').match(/ for this (.+)$/)?.[1];
    if (kind ? kind !== 'game' : !/class="game_genre"/.test(cell)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const [, stars, ratings] = cell.match(/data-tooltip="([\d.]+) average rating from ([\d,]+) total ratings?"/) || [];
    const image = attr(cell.match(/<img\b[^>]*>/)?.[0] || '', 'data-lazy_src');
    items.push({
      key: `itch:${id}`,
      store: 'itch',
      id,
      productId: id,
      title,
      url,
      image: image.startsWith('https://') ? image : '',
      description: decode(cell.match(/class="game_text"[^>]*>([\s\S]*?)<\/div>/)?.[1]).slice(0, 220),
      endDate: null, // only on the sale page
      status: 'available',
      note: '100% off sale',
      saleId,
      saleUrl: `https://itch.io${salePath}`,
      rating: ratingOf(parseFloat(stars), 5, Number((ratings || '').replaceAll(',', ''))),
    });
  }
  return items;
}

/**
 * The sale's own page: discount, end date and which games are in it. Null if it isn't a sale page.
 * @param {string} html
 */
export function parseItchSalePage(html) {
  // The rest of the page advertises other sales.
  const own = html.split(/class="sale_recommendations/)[0];
  if (!/class="promotion_title"/.test(own)) return null;
  const rate = Number(own.match(/class="percent_off">(\d+)%/)?.[1] ?? NaN);
  const dates = own.match(/class="promotion_dates[^"]*">([\s\S]{0,400}?)<\/span>/)?.[1] || '';
  const end = Date.parse(dates.match(/\d{4}-\d\d-\d\dT[\d:]+Z/)?.[0] || '');
  // One-game sales only: prices in cents (min_price is the normal price, 0 for "name your own price").
  let game = null;
  try {
    game = JSON.parse(attr(own.match(/<button\b[^>]*\bbuy_game_btn\b[^>]*>/)?.[0] || '', 'data-game'));
  } catch {}
  return {
    rate,
    endDate: Number.isNaN(end) ? null : new Date(end).toISOString(),
    game: game ? { id: String(game.id), price: game.actual_price, normalPrice: game.min_price } : null,
  };
}

/** One item with what its sale's page says, or null when that page shows it isn't free now. */
export function withSale(item, sale, now = Date.now()) {
  if (!sale) return item; // unreadable: the claim page is checked anyway
  if (sale.rate !== 100 || (sale.endDate && Date.parse(sale.endDate) <= now)) return null;
  if (sale.game?.id === item.id && !(sale.game.price === 0 && sale.game.normalPrice > 0)) return null;
  // Only a sale of a single game says what it normally costs.
  const worth = sale.game?.id === item.id ? worthOf(sale.game.normalPrice / 100) : item.worth;
  return { ...item, endDate: sale.endDate, worth };
}

/** @param {any} settings @param {any[]} [known] The store's list from the last check. */
export async function discoverItch(settings, known = []) {
  const items = new Map();
  const errors = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    let html;
    try {
      html = await fetchText(page === 1 ? SALES_URL : `${SALES_URL}&page=${page}`);
    } catch (e) {
      if (page === 1) throw e;
      errors.push(`page ${page} of the sales: ${e.message}`);
      break;
    }
    // There is always some sale at 90% or more: no cells at all means the page changed.
    if (!/class="game_cell[ "]/.test(html)) {
      if (page === 1) throw new Error("itch.io's sales page has changed: no games found on it");
      break;
    }
    for (const item of parseItchSales(html)) if (!items.has(item.id)) items.set(item.id, item);
  }

  const sales = new Map(); // sale page -> what it says
  // An end date that has passed is looked up again: the sale may have been extended.
  for (const k of known) if (k.saleUrl && Date.parse(k.endDate) > Date.now()) sales.set(k.saleUrl, { rate: 100, endDate: k.endDate, game: null });
  const before = new Map(known.map((k) => [k.key, k]));
  for (const item of items.values()) {
    const k = before.get(item.key);
    item.worth = k?.worth;
    item.priceRead = k?.priceRead === true && k.saleUrl === item.saleUrl;
  }
  // With a minimum price, a page is also read for the price alone, once: a sale of several games has none.
  const toRead = (i) => !sales.has(i.saleUrl) || (settings?.minPrice > 0 && !i.worth && !i.priceRead);
  const read = new Set();
  let lookups = 0;
  // Pages never read come first, so that others without an end date can't take every turn.
  for (const item of [...items.values()].sort((a, b) => Number(a.priceRead) - Number(b.priceRead))) {
    const { saleUrl } = item;
    if (read.has(saleUrl) || !toRead(item)) continue;
    if (lookups++ >= MAX_SALE_LOOKUPS) break;
    try {
      sales.set(saleUrl, parseItchSalePage(await fetchText(saleUrl)) ?? sales.get(saleUrl) ?? null);
      read.add(saleUrl);
    } catch (e) {
      errors.push(`end dates: ${e.message}`);
      break; // the rest just show no end date this time
    }
  }
  const listed = [...items.values()].map((i) => withSale({ ...i, priceRead: i.priceRead || read.has(i.saleUrl) }, sales.get(i.saleUrl)));
  return { items: listed.filter(Boolean), errors };
}
