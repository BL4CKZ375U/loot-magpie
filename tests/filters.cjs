// The price, rating and age filters: what each store says about a game, and what gets skipped.
// Made-up answers, no network.
const assert = require('node:assert/strict');

const iso = (days) => new Date(Date.now() + days * 864e5).toISOString();
const DAY_OFFER = [{ promotionalOffers: [{ startDate: iso(-1), endDate: iso(5), discountSetting: { discountPercentage: 0 } }] }];
const epicGame = (title, slug, namespace, originalPrice, more = {}) => ({
  title, id: `offer-${namespace}`, namespace, description: '', offerType: 'BASE_GAME', keyImages: [],
  price: { totalPrice: { discountPrice: 0, originalPrice } },
  catalogNs: { mappings: [{ pageSlug: slug, pageType: 'productHome' }] }, ...more,
});
// Seen on 30 December 2026: the weekly list gives a price of 0 and a namespace with no ratings.
const WEEKLY = [epicGame('Lantern Isle', 'lantern-isle', 'giveaway', 0, { promotions: { promotionalOffers: DAY_OFFER, upcomingPromotionalOffers: [] } })];
const SALES = [epicGame('Lantern Isle', 'lantern-isle', 'real', 2499), epicGame('Cheap Thing', 'cheap-thing', 'cheap', 199)];

(async () => {
  const { skipReason, ratingOf, isAdult } = await import('../src/shared/filters.js');
  const { DEFAULT_SETTINGS, sanitizeSettings } = await import('../src/shared/constants.js');
  const skip = (item, settings) => skipReason(item, { ...DEFAULT_SETTINGS, ...settings });

  const game = { store: 'gog', worth: 4.99, rating: 60, adult: true };
  assert.equal(skip(game, {}), null, 'nothing is skipped by default');
  assert.deepEqual(skip(game, { minPrice: 5 }), ['skipPrice', '$4.99']);
  assert.equal(skip(game, { minPrice: 4.99 }), null, 'exactly the minimum is enough');
  assert.deepEqual(skip(game, { minRating: 65 }), ['skipRating', 60]);
  assert.deepEqual(skip(game, { skipAdult: true }), ['skipAdultRated']);
  const tagged = { store: 'steam', tagIds: [9, 1667] };
  assert.deepEqual(skip(tagged, { steamSkipTags: { 1667: true } }), ['skipTag', { message: 'tagHorror' }]);
  assert.equal(skip(tagged, { steamSkipTags: { 4085: true } }), null);
  assert.equal(sanitizeSettings({ steamSkipTags: { 1667: true } }).steamSkipTags[1667], true, 'a chosen tag is kept');
  assert.equal(skip({ store: 'prime' }, { minPrice: 5, minRating: 90, skipAdult: true }), null, "what isn't known never skips a game");

  assert.equal(ratingOf(4.5, 5), 90);
  assert.equal(ratingOf(1, 5, 2), undefined, 'two ratings say nothing');
  assert.equal(ratingOf(0, 50, 0), undefined);
  assert.equal(isAdult([{ board: 'PEGI', age: 18 }]), true);
  assert.equal(isAdult([{ board: 'pegiRating', age: '18' }]), true);
  assert.equal(isAdult([{ board: 'ESRB', age: 17 }, { board: 'ACB', age: 18 }]), false, 'Mature 17+ and stricter boards');

  const clean = (minPrice, minRating) => { const s = sanitizeSettings({ minPrice, minRating }); return [s.minPrice, s.minRating]; };
  assert.deepEqual(clean(-3, 400), [0, 100]);
  assert.deepEqual(clean('x', null), [0, 0]);
  assert.deepEqual(clean(4.99, 70), [4.99, 70]);

  /** Answers by address; counts what was asked. @type {(url: string, init: any) => any} */
  let answer = () => ({});
  let asked = [];
  globalThis.fetch = /** @type {any} */ (async (url, init) => {
    assert.ok(init.credentials === 'omit' || /giveaway\/status/.test(url), `no cookies: ${url}`);
    const body = answer(String(url), init);
    asked.push(`${new URL(url).host} ${/query (\w+)/.exec(init.body || '')?.[1] || ''}`.trim());
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  });

  // Epic
  const { discoverEpic } = await import('../src/stores/epic.js');
  let details = () => ({ data: {
    Catalog: { a0: { ageGatings: [{ ageControl: 18, ratingSystem: 'PEGI' }] }, a1: { ageGatings: [] } },
    RatingsPolls: { r0: { averageRating: 3.2 }, r1: null },
  }, errors: [{ message: 'status code 404' }] });
  let detailVars = null;
  const epicAnswer = (url, init) => {
    if (/freeGamesPromotions/.test(url)) return { data: { Catalog: { searchStore: { elements: WEEKLY } } } };
    if (/freeSales/.test(init.body)) return { data: { Catalog: { searchStore: { elements: SALES, paging: { total: SALES.length } } } } };
    if (/offerRegions/.test(init.body)) return { data: { Catalog: {} } };
    detailVars = JSON.parse(init.body).variables;
    return details();
  };
  answer = epicAnswer;
  const epic = async (settings) => {
    asked = [];
    const { items, errors } = await discoverEpic({ ...DEFAULT_SETTINGS, ...settings });
    assert.ok(items.every((i) => !('offer' in i) && !('details' in i)), 'lookup data is not saved');
    return { by: Object.fromEntries(items.map((i) => [i.id, i])), errors, count: items.length };
  };
  let r = await epic({});
  assert.equal(r.count, 2, 'the weekly game is listed once');
  assert.equal(r.by['lantern-isle'].kind, 'weekly');
  assert.equal(r.by['lantern-isle'].worth, 24.99, 'the price comes from the sale list');
  assert.equal(r.by['cheap-thing'].worth, 1.99);
  assert.ok(!asked.some((a) => /filterDetails/.test(a)), 'no ratings lookup while no filter needs it');
  r = await epic({ epicSales: false });
  assert.deepEqual([r.count, r.by['lantern-isle'].worth, asked.some((a) => /freeSales/.test(a))], [1, undefined, false]);
  r = await epic({ epicSales: false, minPrice: 5 });
  assert.deepEqual([r.count, r.by['lantern-isle'].worth], [1, 24.99], 'sales switched off: only asked for prices');
  r = await epic({ minRating: 70 });
  assert.deepEqual(detailVars, { n0: 'real', n1: 'cheap' }, "the game's own namespace, not the giveaway's");
  assert.deepEqual([r.by['lantern-isle'].rating, r.by['lantern-isle'].adult], [64, true]);
  assert.deepEqual([r.by['cheap-thing'].rating, r.by['cheap-thing'].adult], [undefined, false]);
  details = () => ({ errors: [{ message: 'no such field' }] });
  r = await epic({ skipAdult: true });
  assert.equal(r.count, 2, 'a failed ratings lookup still lists the games');
  assert.match(r.errors.join(), /no such field \(rating filters not applied\)/);

  // GOG
  const { discoverGog } = await import('../src/stores/gog.js');
  const product = (id, title, amount, more = {}) => ({
    id, title, slug: title.toLowerCase().replace(/ /g, '_'), price: { finalMoney: { amount: '0.00' }, baseMoney: { amount, currency: 'USD' } },
    reviewsRating: 42, reviewsCount: 300, ratings: [{ name: 'uskRating', ageRating: '18' }], ...more,
  });
  const home = `<script id="gogcom-store-state" type="application/json">${JSON.stringify({
    'x/v1/pages/home': { body: { sections: [{ sectionType: 'GIVEAWAY_SECTION', sectionId: 's1' }] } },
    'x/sections/s1': { body: { properties: { endDate: iso(2), product: { id: 7, title: 'Harbor', slug: 'harbor' } } } },
  })}</script>`;
  answer = (url) => {
    if (/giveaway\/status/.test(url)) return { isClaimed: false };
    if (!/catalog/.test(url)) return home;
    if (/query=/.test(url)) return { products: [product('8', 'Harbor II', '1.00'), product('7', 'Harbor', '14.99')] };
    return { products: [product('9', 'Tiny Quest', '2.49', { reviewsCount: 2, ratings: [] })] };
  };
  asked = [];
  let gog = (await discoverGog(DEFAULT_SETTINGS)).items;
  assert.deepEqual([gog[0].id, gog[0].worth], ['harbor', undefined]);
  assert.equal(asked.length, 3, 'no extra request while no filter needs it');
  assert.deepEqual([gog[1].worth, gog[1].rating, gog[1].adult], [2.49, undefined, false]);
  gog = (await discoverGog({ ...DEFAULT_SETTINGS, minPrice: 5 })).items;
  assert.deepEqual([gog[0].worth, gog[0].rating, gog[0].adult], [14.99, 84, true], 'the giveaway itself, not a game with a similar name');

  // Steam
  const { discoverSteam } = await import('../src/stores/steam.js');
  answer = (url) => {
    if (/search\/results/.test(url)) return { results_html: '<a href="https://store.steampowered.com/app/12/X/" data-ds-appid="12"><span class="title">Orchard</span></a>' };
    if (/GetItems/.test(url)) return { response: { store_items: [{ success: 1, appid: 12, type: 0, best_purchase_option: { original_price_in_cents: '499' } }] } };
    return {};
  };
  // Only the user's own library is read with cookies there.
  const plain = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ ((url, init) => (/userdata/.test(url) ? Promise.resolve(new Response('{}')) : plain(url, init)));
  assert.equal((await discoverSteam(DEFAULT_SETTINGS)).items[0].worth, 4.99);
  globalThis.fetch = plain;

  // itch.io: the price is only on a sale's own page, and a check reads 15 of those.
  const { discoverItch } = await import('../src/stores/itch.js');
  const { waitsForPrice } = await import('../src/shared/filters.js');
  const cell = (n, sale = n) => `<div class="game_cell" data-game_id="${n}"><a class="title game_link" href="https://maker.itch.io/g${n}">G${n}</a>
    <a class="price_tag sale" title="Pay $0 or more for this game" href="/s/${sale}/sale"><span class="price_value">$0</span><span class="sale_tag">-100%</span></a></div>`;
  const salePage = (n, single) => `<h1 class="promotion_title">S</h1><span class="percent_off">100%</span><span class="promotion_dates">${iso(4).slice(0, 19)}Z</span>${single
    ? `<button class="buy_game_btn" data-game="${JSON.stringify({ id: Number(n), actual_price: 0, min_price: 499 }).replaceAll('"', '&quot;')}"></button>` : ''}`;
  let cells = Array.from({ length: 30 }, (_, i) => cell(i + 1)).join('');
  answer = (url) => {
    if (/\/sales\?/.test(url)) return /page=/.test(url) ? '<html></html>' : cells;
    const n = /\/s\/(\d+)\//.exec(url)?.[1];
    return salePage(n, n !== '900');
  };
  const itch = async (minPrice, known) => {
    asked = [];
    const settings = { ...DEFAULT_SETTINGS, minPrice };
    const list = (await discoverItch(settings, known)).items;
    const skipped = list.filter((i) => skipReason(i, settings)).length;
    const waits = list.filter((i) => waitsForPrice(i, settings)).length;
    return { list, counts: [skipped, waits, list.length - skipped - waits] };
  };
  let it = await itch(10);
  assert.deepEqual(it.counts, [15, 15, 0], 'first check: skipped, left for later, claimed');
  assert.ok(asked.length <= 18, 'three lists and 15 sale pages at most');
  it = await itch(10, it.list);
  assert.deepEqual(it.counts, [30, 0, 0], 'the second check reads the rest');
  it = await itch(10, it.list);
  assert.ok(asked.length <= 3, 'and then no page is read again');
  // An update from 2.3.0, or the filter switched on later: end dates are known, prices aren't.
  const old = it.list.map(({ worth, priceRead, ...i }) => i);
  assert.deepEqual((await itch(10, old)).counts, [15, 15, 0]);
  assert.deepEqual((await itch(0, old)).counts, [0, 0, 30], 'without a minimum nothing waits');
  assert.ok(asked.length <= 3, 'and nothing is read again');
  assert.deepEqual((await itch(4, it.list)).counts, [0, 0, 30], 'dear enough');
  // A sale of several games never says a price: read once, then claimed.
  cells = cell(1, 900) + cell(2, 900);
  it = await itch(10);
  assert.deepEqual(it.counts, [0, 0, 2]);
  it = await itch(10, it.list);
  assert.deepEqual(it.counts, [0, 0, 2]);
  assert.ok(asked.length <= 3);
  // A page that can't be read now is tried again, and its game isn't claimed meanwhile.
  const fine = answer;
  answer = (url) => { if (/\/s\//.test(url)) throw new Error('offline'); return fine(url); };
  assert.deepEqual((await itch(10)).counts, [0, 2, 0]);

  // Other stores
  const { discoverOther } = await import('../src/stores/other.js');
  const gp = (id, worth) => ({ id, title: `G${id} Giveaway`, platforms: 'VR', status: 'Active', worth, open_giveaway_url: `https://www.gamerpower.com/open/${id}` });
  answer = () => [gp(1, '$9.99'), gp(2, 'N/A')];
  assert.deepEqual((await discoverOther(DEFAULT_SETTINGS)).items.map((i) => i.worth), [9.99, undefined]);

  console.log('Filters: PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
