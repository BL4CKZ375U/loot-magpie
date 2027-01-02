// The website's list of free games: what gets on it, and what stays when a store can't be read.
const assert = require('node:assert/strict');

(async () => {
  const { egdataSales, endedGames, entries, epicSales, exactPhones, itchPage, leftOver, onlyOnce, sameOnSteam } = await import('../tools/free-games.mjs');
  const now = Date.parse('2027-01-02T12:00:00Z');
  const item = (key, more) => ({ key, store: 'epic', title: key, url: `https://store.epicgames.com/en-US/p/${key}`, status: 'available', endDate: '2027-01-07T16:00:00.000Z', ...more });
  const list = entries([
    item('fine'),
    item('ended', { endDate: '2027-01-02T11:59:00.000Z' }),
    item('owned', { status: 'owned' }),
    item('adults', { adult: true }),
    item('script', { url: 'javascript:alert(1)' }),
    item('soon', { status: 'upcoming', startDate: '2027-01-07T16:00:00.000Z', endDate: '2027-01-14T16:00:00.000Z' }),
  ], [{ key: 'fine', until: '2027-01-07T16:00:00.000Z', since: '2026-12-31T16:00:00.000Z' }, { key: 'soon', until: null, since: 'x' }], now);
  assert.deepEqual(list.map((g) => g.key), ['fine', 'soon']);
  assert.equal(list[0].since, '2026-12-31T16:00:00.000Z', 'the same giveaway is not new again');
  assert.equal(list[1].since, '2027-01-02T12:00:00.000Z', 'another end date is a new giveaway');
  assert.equal(list[1].from, '2027-01-07T16:00:00.000Z');

  // Epic's 100%-off sales, as GamerPower's feed gives them.
  const gp = (id, title, more) => ({ id, title, type: 'Game', status: 'Active', worth: '$4.99', platforms: 'PC, Epic Games Store', end_date: '2027-01-09 23:59:00', published_date: '2027-01-02 09:00:00', thumbnail: 'https://www.gamerpower.com/a.jpg', open_giveaway_url: `https://www.gamerpower.com/open/${id}`, ...more });
  const weekly = [item('big-heist', { title: 'BIG HEIST 3', kind: 'weekly' })];
  const sales = epicSales([
    gp(1, 'Big Heist 3 (Epic Games) Giveaway', { worth: '$29.99' }),
    gp(2, 'Small Sale (Epic Games) Giveaway'),
    gp(3, 'Phone Game (Mobile) Giveaway', { platforms: 'Epic Games Store, iOS, Android' }),
    gp(4, 'Extras (Epic Games) Giveaway', { type: 'DLC' }),
    gp(5, 'Other (Steam) Giveaway', { platforms: 'PC, Steam' }),
    gp(6, 'Bad Link (Epic Games) Giveaway', { open_giveaway_url: 'javascript:alert(1)' }),
    gp(7, 'No End (Epic Games) Giveaway', { end_date: 'N/A', worth: 'N/A' }),
  ], weekly);
  assert.deepEqual(sales.map((g) => [g.title, g.worth || null, g.endDate]), [['Small Sale', 4.99, '2027-01-09T00:00:00.000Z'], ['No End', null, null]]);
  assert.equal(weekly[0].worth, 29.99, 'the weekly game is not listed twice, and gets its price');
  // While egdata can't be read, GamerPower only adds what started after the list was made.
  const seen = { at: '2027-01-02T10:00:00Z', games: [{ title: 'Small Sale' }] };
  const both = epicSales([gp(2, 'SMALL sale (Epic Games) Giveaway', { published_date: '2027-01-02 11:00:00' }), gp(8, 'Over Already (Epic Games) Giveaway'), gp(9, 'Brand New (Epic Games) Giveaway', { published_date: '2027-01-02 11:00:00' })], [], seen);
  assert.deepEqual(both.map((g) => [g.title, g.endDate]), [['Brand New', '2027-01-09T00:00:00.000Z']]);
  assert.deepEqual(entries([{ ...both[0], endDate: '2027-01-02T00:00:00.000Z' }], [], now), [], 'on its last day a sale without a time is gone');

  // egdata: exact times; only what has a page, a price and a running 100% discount.
  const eg = (title, slug, more, rule) => ({
    title, offerType: 'BASE_GAME', offerMappings: [{ pageType: 'productHome', pageSlug: slug }], keyImages: [{ type: 'Thumbnail', url: 'https://cdn1.epicgames.com/a.jpg' }],
    price: { originalPrice: 499, discountPrice: 0, appliedRules: [{ discountSetting: { discountPercentage: 0 }, startDate: '2026-12-10T01:28:00.000Z', endDate: '2027-01-09T01:28:00.000Z', ...rule }] }, ...more,
  });
  const twice = [item('big-heist', { title: 'BIG HEIST 3', kind: 'weekly' })];
  const got = egdataSales([
    eg('Small Sale', 'small-sale-1'),
    eg('Big Heist 3', 'big-heist'),
    eg('Over', 'over', {}, { endDate: '2027-01-02T11:59:00.000Z' }),
    eg('Half Price', 'half', {}, { discountSetting: { discountPercentage: 50 } }),
    eg('No Page', '', { offerMappings: [] }),
    eg('Never Cost Anything', 'free', { price: { originalPrice: 0, discountPrice: 0 } }),
    eg('Chuck Test BaseGame', 'chuck-test'),
    eg('Coins', 'coins', { offerType: 'IN_GAME_PURCHASE' }),
    eg('Extra', 'extra', { offerType: 'DLC', offerMappings: [{ pageType: 'productHome', pageSlug: 'its-game' }, { pageType: 'offer', pageSlug: 'extra' }] }),
    eg('Pocket', 'pocket-android-ddf622'),
  ], twice, now);
  assert.deepEqual(got.sales.map((g) => [g.title, g.key, g.kind, g.worth, g.endDate]), [['Small Sale', 'epic:small-sale-1', 'sale', 4.99, '2027-01-09T01:28:00.000Z'], ['Extra', 'epic:extra', 'addon', 4.99, '2027-01-09T01:28:00.000Z']]);
  assert.equal(twice[0].worth, 4.99);
  const phone = [{ title: 'Pocket', where: 'Android, iOS', until: '2027-01-09T23:59:00.000Z' }];
  exactPhones(phone, got.phones);
  assert.equal(phone[0].until, '2027-01-09T01:28:00.000Z');

  const shown = entries([...weekly, ...sales], [], now);
  assert.deepEqual(shown.map((g) => g.kind), ['Free this week', '100% off', '100% off']);
  assert.equal(shown[1].image, 'https://www.gamerpower.com/a.jpg');
  assert.ok(!('image' in entries([item('x', { image: 'javascript:alert(1)' })], [], now)[0]));

  const old = { at: '2027-01-01T12:00:00Z', games: [{ key: 'a', until: '2027-01-02T11:00:00Z' }, { key: 'b', until: '2027-01-03T11:00:00Z' }, { key: 'c', until: null }] };
  assert.deepEqual(leftOver(old, now).map((g) => g.key), ['b', 'c'], 'a store that cannot be read keeps what has not ended');
  assert.deepEqual(leftOver({ ...old, at: '2026-12-20T12:00:00Z' }, now).map((g) => g.key), ['b'], 'without an end date, not for long');
  assert.deepEqual(leftOver(undefined, now), []);

  // An add-on is called one, and a Korean text is left out.
  assert.equal(entries([item('dlc', { type: 'dlc' })], [], now)[0].kind, 'Add-on');
  assert.ok(!('about' in entries([item('ko', { description: '늘 그랬듯이' })], [], now)[0]));

  // What an itch.io page says about genres and AI.
  const info = (ai) => `<tr><td>Genre</td><td><a href="/x">Role Playing</a>, <a href="/y">Adventure</a></td></tr>${ai ? `<tr><td>AI Disclosure</td><td><a href="/z">${ai}</a></td></tr>` : ''}`;
  assert.deepEqual(itchPage(info('AI Assisted, Graphics')), { genres: ['RPG', 'Adventure'], ai: true });
  assert.equal(itchPage(info('No generative AI was used')).ai, false);
  assert.equal(itchPage(info('')).ai, false);

  // Every language of the page has every text, with the same places for values.
  const texts = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'site', 'free-games.i18n.json'), 'utf8'));
  const slots = (s) => String(s).match(/\$\d/g)?.sort().join() || '';
  for (const [l, t] of Object.entries(texts)) {
    for (const [k, v] of Object.entries(texts.en)) {
      assert.ok(t[k]?.length, `${l}: ${k} is missing`);
      assert.equal(k === 'genres' ? t[k].length : slots(t[k]), k === 'genres' ? v.length : slots(v), `${l}: ${k}`);
    }
  }

  // What ended stays for a week, once, and not when the game is free again.
  const url = 'https://a.itch.io/x';
  const before = {
    stores: { itch: { games: [{ title: 'Gone', url, until: '2027-01-02T11:00:00Z' }, { title: 'Still On', url, until: '2027-01-03T11:00:00Z' }, { title: 'Back Again', url, until: '2027-01-02T10:00:00Z' }] } },
    ended: [{ title: 'gone', url, store: 'itch', until: '2027-01-01T10:00:00Z' }, { title: 'Long Gone', url, store: 'gog', until: '2026-12-20T10:00:00Z' }, { title: 'Earlier', url, store: 'gog', until: '2026-12-30T10:00:00Z' }],
  };
  assert.deepEqual(endedGames(before, { epic: { games: [{ title: 'Back again' }] } }, now).map((g) => [g.title, g.store]), [['Gone', 'itch'], ['Earlier', 'gog']]);

  // GamerPower's copy of a store's own game goes, its price stays; a phone game is another game.
  const both2 = { itch: { games: [{ title: 'Twice', worth: null }] }, other: { games: [{ title: 'TWICE', worth: 4.99, where: 'itch.io' }, { title: 'Twice', worth: 1, where: 'Android, iOS' }, { title: 'Once', where: 'Ubisoft' }] } };
  onlyOnce(both2);
  assert.deepEqual([both2.itch.games[0].worth, both2.other.games.map((g) => g.title)], [4.99, ['Twice', 'Once']]);

  // Reviews only for the same game: two with one title are no answer, and itch.io's author must fit.
  const on = (name, ...developers) => ({ id: 1, name, developers });
  assert.ok(sameOnSteam({ title: 'Big Game', url: 'https://www.gog.com/x' }, [on('BIG GAME®', 'A'), on('Big Game 2', 'A')]));
  assert.equal(sameOnSteam({ title: 'Big Game', url: 'https://www.gog.com/x' }, [on('Big Game', 'A'), on('Big Game', 'B')]), null);
  assert.equal(sameOnSteam({ title: 'Big Game', url: 'https://someone.itch.io/big-game' }, [on('Big Game', 'Other Studio')]), null);
  assert.ok(sameOnSteam({ title: 'Big Game', url: 'https://otherstudio.itch.io/big-game' }, [on('Big Game', 'Other Studio')]));
  console.log('free-games: PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
