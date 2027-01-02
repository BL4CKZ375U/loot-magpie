// End-to-end checks against mocked store sites: no real store is contacted.
// Usage: node tests/e2e.cjs <scenario>   |   node tests/e2e.cjs --list
// Normally run through `npm test` (tests/run.cjs), after `npm run build`.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { WORK, testBuild, launchOptions } = require('./helpers.cjs');

const scenario = process.argv[2];

const html = (body) => ({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>` });
const now = Date.now();
const iso = (d) => new Date(now + d * 864e5).toISOString();

// The EU's question after a free Fab order (the words two users of another tool reported).
const WITHDRAWAL = 'If you get immediate access, you will lose your 14-day cancellation right granted by law.';
const scenarios = {
  steam: {
    stores: ['steam'],
    async routes(ctx, st) {
      st.owned = false;
      await ctx.addCookies([{ name: 'sessionid', value: 'abc123', domain: 'store.steampowered.com', path: '/' }]);
      await ctx.route(/steampowered\.com/, async (route) => {
        const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
        if (st.refuses && u.pathname.startsWith('/search/results')) return route.fulfill({ status: 429, body: '' });
        if (u.pathname.startsWith('/search/results')) {
          return route.fulfill({ json: { success: 1, results_html:
            `<a href="https://store.steampowered.com/app/1234/Pixel_Orchard/?snr=1" data-ds-appid="1234" data-ds-tagids="[1,2]" data-ds-descids="[]" class="search_result_row"><div class="search_price_discount_combined" data-price-final="0"></div><img src="https://x/cap.jpg"><span class="title">Pixel Orchard</span></a>` +
            `<a href="https://store.steampowered.com/app/999/Paid_Thing/" data-ds-appid="999" class="search_result_row"><div data-price-final="1999"></div><span class="title">Paid Thing</span></a>` } });
        }
        if (u.pathname.startsWith('/api/appdetails')) return route.fulfill({ json: { 1234: { success: true, data: { type: 'game', header_image: '', short_description: 'Cozy farming &amp; puzzles.' } } } });
        if (u.pathname.startsWith('/appreviews')) return route.fulfill({ json: { query_summary: { total_reviews: 500, total_positive: 450 } } });
        if (u.pathname.startsWith('/dynamicstore/userdata')) return route.fulfill({ json: { rgOwnedApps: st.owned && !st.lapsed ? [1234] : [] } });
        if (u.pathname.startsWith('/freelicense/addfreelicense/4242') && req.method() === 'POST') {
          if (st.steamReply === 'busy') return route.fulfill(html(`<div class="page_content"><h2 class="pageheader">Oops, sorry!</h2></div><div id="error_box"><h3>An error was encountered while processing your request:</h3><span class="error">You have made too many requests. Please wait and try your request again later.</span></div>`));
          if (st.steamReply === 'refused') return route.fulfill(html(`<div class="page_content"><h2 class="pageheader">Oops, sorry!</h2></div><div id="error_box"><h3>An error was encountered while processing your request:</h3><span class="error">There was a problem adding this product to your Steam account.</span></div>`));
          if (/sessionid=abc123/.test(req.postData() || '')) st.owned = true;
          return route.fulfill({ json: [] });
        }
        if (u.pathname.startsWith('/app/1234')) {
          st.lapsed = false;
          return route.fulfill(html(`<div id="FGC" data-x="clobber"></div><div id="global_header"><div id="global_actions"><div id="account_pulldown">player</div></div></div>
            ${st.owned ? '<div class="game_area_already_owned">In library</div>' : ''}
            <div class="game_area_purchase_game"><h1>Get Pixel Orchard</h1><div class="discount_pct">-100%</div>
            <form name="add_to_cart_4242" action="https://store.steampowered.com/freelicense/addfreelicense/4242" method="POST">
              <input type="hidden" name="sessionid" value="abc123"></form>
            <a class="btn_green" href="javascript:addToCart(4242);">Add to Account</a></div>`));
        }
        return route.fulfill({ status: 404, body: '' });
      });
    },
    expect: (s) => s.claimed['steam:1234']?.how === 'claimed' && s.claimed['steam:1234'].verified === true && !(s.games.steam || []).some((g) => g.title === 'Paid Thing'),
  },



  // Firefox for Android has no windows, only tabs: claims, and what a click on a notification opens, still work.
  nowindows: {
    stores: ['steam'],
    settings: { tabMode: 'window' },
    async before(sw) { await sw.evaluate(() => Object.defineProperty(chrome, 'windows', { value: undefined, configurable: true })); },
    async routes(ctx, st) { await scenarios.steam.routes(ctx, st); },
    async after(page, sw, st) {
      st.without = await sw.evaluate(async () => {
        chrome.action.openPopup = () => Promise.reject(new Error('no'));
        await chrome.notifications.onClicked.dispatch('fgc-claimed');
        return typeof chrome.windows === 'undefined';
      });
      const open = () => page.context().pages().filter((p) => p.url().endsWith('popup.html?page')).length;
      for (let i = 0; i < 40 && !open(); i++) await new Promise((r) => setTimeout(r, 250));
      await new Promise((r) => setTimeout(r, 1000)); // a second one would show by now
      st.popupTabs = open();
    },
    expect: (s, st) => st.without && st.popupTabs === 1 && s.claimed['steam:1234']?.how === 'claimed',
  },

  // Steam's sign-in had lapsed: opening one page renews it, and the game turns out to be owned.
  steamrenews: {
    stores: ['steam'],
    async routes(ctx, st) { await scenarios.steam.routes(ctx, st); st.lapsed = true; st.owned = true; },
    expect: (s, st) => !st.lapsed && s.games.steam[0].status === 'owned' && !Object.keys(s.attempts || {}).length &&
      st.hits.filter((h) => h.includes('/app/1234')).length === 1 && !st.hits.some((h) => h.startsWith('POST')),
  },

  // Steam turns the check down: automatic checks leave it alone, "Check now" asks again.
  steampaused: {
    stores: ['steam'],
    async routes(ctx, st) { await scenarios.steam.routes(ctx, st); st.refuses = true; },
    async after(page, sw, st, waitIdle) {
      const get = () => sw.evaluate(() => chrome.storage.local.get(null));
      const asked = () => st.hits.filter((h) => h.includes('/search/results')).length;
      st.first = await get();
      const before = st.hits.length;
      await sw.evaluate(async () => {
        await chrome.storage.local.set({ lastRun: { at: Date.now() - 36e5, trigger: 'manual' } });
        await chrome.alarms.create('fgc-check', { when: Date.now() });
      });
      for (let i = 0; i < 30 && (await get()).lastRun.trigger === 'manual'; i++) await new Promise((r) => setTimeout(r, 500));
      await waitIdle();
      st.quiet = st.hits.length === before;
      st.second = await get();
      st.refuses = false;
      const was = asked();
      await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:runNow' }));
      await waitIdle();
      st.asked = asked() > was;
    },
    expect: (s, st) => st.first.storeStatus.steam.status === 'refused' && st.first.steamWaitUntil > Date.now() + 20 * 36e5 && st.quiet &&
      st.second.lastRun.trigger !== 'manual' && st.second.storeStatus.steam.status === 'refused' && st.asked && !s.steamWaitUntil && s.storeStatus.steam.status === 'ok',
  },

  // Steam refuses the licence with its real "Oops, sorry!" page: unavailable, not retried.
  steamrefused: {
    stores: ['steam'],
    async routes(ctx, st) { await scenarios.steam.routes(ctx, st); st.steamReply = 'refused'; },
    expect: (s) => s.attempts['steam:1234']?.status === 'unavailable' && /problem adding this product/.test(s.attempts['steam:1234']?.message),
  },

  // itch.io: a paid game at 100% off, through the creator's own pages.
  itch: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st); },
    expect: (s, st) =>
      s.claimed['itch:101']?.how === 'claimed' && s.claimed['itch:101'].verified === true && st.claims === 1 && !st.paid &&
      s.games.itch.length === 1 && s.games.itch[0].endDate?.startsWith(st.end.slice(0, 10)) && !st.leaked,
  },
  // Already in the library: seen on the game page, nothing is claimed.
  itchowned: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { owned: true }); },
    expect: (s, st) => s.claimed['itch:101']?.how === 'owned' && !st.claims && !st.paid,
  },
  // The sale ended after the list was read: the page shows a price, and nothing is clicked.
  itchpaid: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { price: 499 }); },
    expect: (s, st) => !s.claimed['itch:101'] && s.attempts['itch:101']?.status === 'notFree' && !st.claims && !st.paid && !st.downloads,
  },
  // "Not free" was about the old sale: the same game in a later sale is claimed.
  itchnewsale: {
    stores: ['itch'],
    async routes(ctx, st) { st.o = { price: 499 }; await itchRoutes(ctx, st, st.o); },
    async after(page, sw, st, waitIdle) {
      st.first = (await sw.evaluate(() => chrome.storage.local.get('attempts'))).attempts['itch:101'];
      const again = async () => {
        await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:runNow' }));
        await new Promise((r) => setTimeout(r, 500));
        await waitIdle();
      };
      await again();
      st.sameSale = st.hits.filter((h) => h.endsWith('/lantern-bay')).length;
      Object.assign(st.o, { sale: 9002, price: 0 });
      await again();
    },
    expect: (s, st) => st.first?.status === 'notFree' && st.first.saleId === '9001' && st.sameSale === 1 && s.claimed['itch:101']?.how === 'claimed',
  },
  // A page that isn't the game's (too many requests, an outage) is tried again later.
  itchbroken: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { broken: true }); },
    expect: (s, st) => s.attempts['itch:101']?.status === 'error' && s.attempts['itch:101'].count === 1 && !st.claims,
  },
  // GamerPower lists the same itch.io game: shown once.
  itchtwice: {
    stores: ['itch', 'other'],
    async routes(ctx, st) {
      await itchRoutes(ctx, st);
      const g = (id, title) => ({ id, title, platforms: 'PC, Itch.io', status: 'Active', end_date: 'N/A', open_giveaway_url: `https://www.gamerpower.com/open/${id}` });
      await ctx.route(/gamerpower\.com/, (r) => r.fulfill({ json: [g(1, 'Lantern Bay (itch.io) Giveaway'), g(2, 'Paper Moon (itch.io) Giveaway')] }));
    },
    expect: (s) => s.claimed['itch:101'] && s.games.other.map((x) => x.title).join() === 'Paper Moon',
  },
  // Free on the game page, but the price box says otherwise: the box wins.
  itchpaidbox: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { box: '$4.99' }); },
    expect: (s, st) => !s.claimed['itch:101'] && s.attempts['itch:101']?.status === 'notFree' && !st.claims && !st.paid && !st.downloads,
  },
  // Signed out, itch.io's button would create an account: it's never pressed.
  itchloggedout: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { loggedOut: true }); },
    expect: (s, st) => !s.claimed['itch:101'] && s.storeStatus.itch?.status === 'notLoggedIn' && !st.claims && !st.paid,
  },
  // A sale for downloads only has no claim box.
  itchdownloadonly: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { downloadOnly: true }); },
    expect: (s, st) => !s.claimed['itch:101'] && s.attempts['itch:101']?.status === 'unavailable' && /download only/.test(s.attempts['itch:101'].message) && !st.claims,
  },
  // The claim is sent, but the box stays: not counted as claimed.
  itchnotconfirmed: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { refuse: true }); },
    expect: (s, st) => !s.claimed['itch:101'] && s.attempts['itch:101']?.status === 'error' && st.claims === 1 && !st.paid,
  },
  // The box is gone, but without itch.io's notice (as on an error page): not counted either.
  itchnonotice: {
    stores: ['itch'],
    async routes(ctx, st) { await itchRoutes(ctx, st, { noNotice: true }); },
    expect: (s, st) => !s.claimed['itch:101'] && /did not confirm/.test(s.attempts['itch:101']?.message) && st.claims === 1,
  },
  // Epic's block after many claims: one try, then no automatic claims for a day.
  epiclimit: {
    stores: ['epic'],
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, limit: true }); },
    async after(page, sw, st, waitIdle) {
      st.tries = () => st.hits.filter((h) => h.endsWith('/p/hollow-lantern')).length;
      st.first = st.tries();
      await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:runNow' }));
      await new Promise((r) => setTimeout(r, 500));
      await waitIdle();
      st.second = st.tries();
      st.saved = await sw.evaluate(() => chrome.storage.local.get(null));
      st.limitOver = true; // "Claim now" works meanwhile, and a claim ends the pause
      await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:claim', key: 'epic:hollow-lantern' }));
      await new Promise((r) => setTimeout(r, 500));
      await waitIdle();
    },
    expect: (s, st) =>
      !Object.keys(st.saved.claimed || {}).length && st.saved.attempts['epic:hollow-lantern']?.status === 'limited' && st.saved.attempts['epic:hollow-lantern'].count === 1 &&
      st.saved.epicLimitUntil > Date.now() + 23 * 3_600_000 && st.first === 3 && st.second === 3 && // one try and two looks at the library, then nothing
      s.claimed['epic:hollow-lantern']?.how === 'claimed' && s.epicLimitUntil === undefined,
  },
  // Epic says "no more free games" although the order went through: claimed, and no pause.
  epiclimitfalse: {
    stores: ['epic'],
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, limitLate: true }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && s.claimed['epic:hollow-lantern'].verified === true && s.epicLimitUntil === undefined && !s.attempts['epic:hollow-lantern'],
  },
  // IndieGala's daily wheel: one spin, confirmed by the reloaded page, never in the claim history.
  // A second check on the same day doesn't open it again.
  wheel: {
    stores: ['indiegala'],
    settings: { autoClaim: false, indiegalaWheel: true },
    async routes(ctx, st) { await wheelRoutes(ctx, st); },
    async after(page, sw, st, waitIdle) {
      await sw.evaluate(() => chrome.storage.local.get('wheel')).then((s) => { st.first = s.wheel; });
      await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:runNow' }));
      await new Promise((r) => setTimeout(r, 500));
      await waitIdle();
    },
    expect: (s, st) =>
      st.spins === 1 && s.wheel?.status === 'claimed' && s.wheel.at === st.first.at && s.log.some((l) => /wheel spun: 10 GalaSilver/.test(l.text || l.message || l.msg || JSON.stringify(l))) &&
      !Object.keys(s.claimed || {}).length,
  },
  // On from the start. An automatic check spins it only when IndieGala's games are claimed automatically too.
  wheelauto: {
    stores: ['indiegala'],
    newDefaults: true,
    async routes(ctx, st) { await wheelRoutes(ctx, st); },
    async after(page, sw, st, waitIdle) {
      const check = async (autoClaim) => {
        st.used = false; // the next day
        await sw.evaluate(async (on) => {
          const { settings, games } = await chrome.storage.local.get(['settings', 'games']);
          const claimed = Object.fromEntries(games.indiegala.map((g) => [g.key, { key: g.key, store: 'indiegala', title: g.title, how: 'owned', at: Date.now() }]));
          await chrome.storage.local.set({ settings: { ...settings, autoClaim: on }, claimed, lastRun: null });
          await chrome.storage.local.remove('wheel');
          await chrome.alarms.create('fgc-check', { when: Date.now() });
        }, autoClaim);
        for (let i = 0; i < 60; i++) {
          if ((await sw.evaluate(() => chrome.storage.local.get('lastRun'))).lastRun) break;
          await new Promise((r) => setTimeout(r, 500));
        }
        await waitIdle();
        return st.spins || 0;
      };
      st.counts = [st.spins || 0, await check(false), await check(true)];
    },
    expect: (s, st) => st.counts.join() === '1,1,2',
  },
  // The update to 2.8.0: stores that were never switched on get the new start values, once.
  olddefaults: {
    stores: ['indiegala'],
    settings: { autoClaim: false },
    async routes(ctx, st) { await wheelRoutes(ctx, st); },
    async after(page, sw, st) {
      const update = (stores, first) => sw.evaluate(async ([on, again]) => {
        const { settings } = await chrome.storage.local.get('settings');
        Object.assign(settings, { stores: { ...settings.stores, ...on }, indiegalaWheel: false, primeDestinations: { aga: true, epic: false, gog: false, microsoft: false, legacy: false } });
        await chrome.storage.local.set({ settings });
        if (again) await chrome.storage.local.remove('newDefaults');
        /** @type {any} */ (chrome.runtime.onInstalled).dispatch({ reason: 'update', previousVersion: '2.7.0' });
        await new Promise((r) => setTimeout(r, 1500));
        const now = await chrome.storage.local.get(['settings', 'newDefaults']);
        return [now.settings.indiegalaWheel, now.settings.primeDestinations.epic, now.newDefaults].join();
      }, [stores, first]);
      st.updates = [
        await update({ indiegala: true, prime: false }, true),
        await update({ indiegala: false, prime: true }, true),
        await update({ indiegala: false, prime: false }, false),
      ];
    },
    expect: (s, st) => st.updates.join(' ') === 'false,true,true true,false,true false,false,true',
  },
  wheeloff: {
    stores: ['indiegala'],
    settings: { autoClaim: false, indiegalaWheel: false },
    async routes(ctx, st) { await wheelRoutes(ctx, st); },
    expect: (s, st) => !st.spins && !s.wheel && !st.hits.some((h) => h.includes('/showcase')),
  },
  wheelused: {
    stores: ['indiegala'],
    settings: { autoClaim: false, indiegalaWheel: true },
    async routes(ctx, st) { st.used = true; await wheelRoutes(ctx, st); },
    expect: (s, st) => !st.spins && s.wheel?.status === 'owned',
  },
  // IndieGala says "Congrats!" although the spin failed: not believed, and not spun twice.
  wheelfailed: {
    stores: ['indiegala'],
    settings: { autoClaim: false, indiegalaWheel: true },
    async routes(ctx, st) { st.refuse = true; await wheelRoutes(ctx, st); },
    expect: (s, st) => st.spins === 1 && s.wheel?.status === 'error',
  },
  wheelloggedout: {
    stores: ['indiegala'],
    settings: { autoClaim: false, indiegalaWheel: true },
    async routes(ctx, st) { st.loggedOut = true; await wheelRoutes(ctx, st); },
    // A slow page looks the same: the store itself isn't marked as logged out.
    expect: (s, st) => !st.spins && s.wheel?.status === 'notLoggedIn' && s.storeStatus.indiegala?.status === 'ok',
  },
  // STOVE: the $0 order in the window on the game's page, then the page says "In Library".
  stove: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st); },
    expect: (s, st) =>
      s.claimed['stove:900001']?.how === 'claimed' && s.claimed['stove:900001'].verified === true && st.orders === 1 && st.nation === 'US' && !st.leaked && !st.cart,
  },
  stoveowned: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st, { owned: true }); },
    expect: (s, st) => s.claimed['stove:900001']?.how === 'owned' && !st.orders,
  },
  stoveloggedout: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st, { loggedOut: true }); },
    expect: (s, st) => s.storeStatus.stove?.status === 'notLoggedIn' && !Object.keys(s.claimed || {}).length && !st.orders,
  },
  // The page says free, the final amount doesn't: never ordered. (The struck-through price is no reason to stop.)
  stovepaid: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st, { total: '$4.99', button: 'Purchase $4.99' }); },
    expect: (s, st) => s.attempts['stove:900001']?.status === 'notFree' && !st.orders,
  },
  // The two amounts disagree: stop.
  stovemixed: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st, { total: '$0.00', button: 'Purchase ₩5,500' }); },
    expect: (s, st) => s.attempts['stove:900001']?.status === 'notFree' && !st.orders,
  },
  stoveothergame: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st, { inOrder: 'Another Game' }); },
    expect: (s, st) => /something else/.test(s.attempts['stove:900001']?.message) && !st.orders,
  },
  // The option is off: the extension opens the order and waits; the user presses the button.
  stoveterms: {
    stores: ['stove'],
    settings: { stoveAcceptTerms: false },
    async routes(ctx, st) { await stoveRoutes(ctx, st, { userPresses: 9000 }); },
    expect: (s, st) => s.claimed['stove:900001']?.how === 'claimed' && st.orders === 1 && st.pressedBy === 'user' && s.log.some((l) => /agree to its order notes/.test(l.msg)),
  },
  // Two boxes: the terms are ticked, the one about personal data is left to the user.
  stoveconsent: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st, { consent: true, userPresses: 9000 }); },
    expect: (s, st) => s.claimed['stove:900001']?.how === 'claimed' && st.orders === 1 && st.pressedBy === 'user' && st.boxes === 'true,false',
  },
  // The order never reaches the library: an error, tried again later, and ordered only once.
  stovenotconfirmed: {
    stores: ['stove'],
    async routes(ctx, st) { await stoveRoutes(ctx, st, { lost: true }); },
    expect: (s, st) => !s.claimed['stove:900001'] && /did not confirm/.test(s.attempts['stove:900001']?.message) && st.orders === 1,
  },
  // Steam's rate limit: an ordinary failure, retried later.
  steambusy: {
    stores: ['steam'],
    async routes(ctx, st) { await scenarios.steam.routes(ctx, st); st.steamReply = 'busy'; },
    expect: (s) => s.attempts['steam:1234']?.status === 'error' && /limiting requests/.test(s.attempts['steam:1234']?.message),
  },

  epic: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st) { st.notes = Object.keys(await sw.evaluate(() => chrome.notifications.getAll())); },
    expect: (s, st) =>
      s.claimed['epic:hollow-lantern']?.how === 'claimed' && s.claimed['epic:hollow-lantern'].verified === true && st.notes.includes('fgc-claimed') &&
      s.games.epic.some((g) => g.title === 'Mystery game' && g.status === 'upcoming') && Object.keys(s.claimed).length === 1,
  },

  // Three orders in five minutes: the next one waits. Two orders, or a game already owned: no wait, no order counted.
  epicorders: {
    stores: ['epic'],
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      const get = () => sw.evaluate(() => chrome.storage.local.get(null));
      const placed = () => st.hits.filter((h) => h.endsWith('/__fgc/ordered')).length;
      // Checks again as if the game were new, with orders placed this many seconds ago.
      const again = async (ages, owned, meanwhile = null) => {
        st.owned = owned;
        const from = placed();
        await sw.evaluate(async (list) => {
          await chrome.storage.local.set({ claimed: {}, attempts: {}, epicOrders: list.map((s) => Date.now() - s * 1000) });
        }, ages);
        await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:runNow' }));
        let wait = null;
        let early = 0;
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 250));
          const { running } = await get();
          if (running?.waitStore === 'epic') {
            if (!wait && meanwhile) await sw.evaluate(meanwhile);
            wait = running.waitUntil;
          }
          if (wait && Date.now() < wait) early = placed() - from;
        }
        await waitIdle();
        const s = await get();
        return { wait, early, placed: placed() - from, orders: s.epicOrders, how: s.claimed['epic:hollow-lantern']?.how };
      };
      const r = (st.r = {});
      const first = (await get()).epicOrders;
      r.counted = first?.length === 1 && placed() === 1;
      const third = await again([200, 100], false);
      r.thirdAtOnce = !third.wait && third.placed === 1 && third.how === 'claimed' && third.orders.length === 3;
      const fourth = await again([280, 200, 100], false);
      r.fourthWaits = !!fourth.wait && !fourth.early && fourth.placed === 1 && fourth.how === 'claimed' && fourth.orders.at(-1) >= fourth.wait;
      // Ignored, automatic claiming switched off, or Epic set to "Only list" during the wait: not claimed after it.
      const ignored = await again([285, 200, 100], false, () => chrome.storage.local.set({ ignored: { 'epic:hollow-lantern': true } }));
      r.ignoredMeanwhile = !!ignored.wait && !ignored.placed && !ignored.how;
      await sw.evaluate(() => chrome.storage.local.set({ ignored: {} }));
      const claiming = (on) => sw.evaluate(async (v) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...settings, autoClaim: v } });
      }, on);
      const off = await again([285, 200, 100], false, async () => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...settings, autoClaim: false } });
      });
      r.offMeanwhile = !!off.wait && !off.placed && !off.how;
      await claiming(true);
      const listOnly = (on) => sw.evaluate(async (v) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...settings, listOnly: { ...settings.listOnly, epic: v } } });
      }, on);
      const listed = await again([285, 200, 100], false, async () => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...settings, listOnly: { ...settings.listOnly, epic: true } } });
      });
      r.listOnlyMeanwhile = !!listed.wait && !listed.placed && !listed.how;
      await listOnly(false);
      const owned = await again([200, 100], true);
      r.ownedNotCounted = !owned.wait && !owned.placed && owned.how === 'owned' && owned.orders.length === 2;
      console.log('orders:', JSON.stringify({ r, third, fourth, owned }));
    },
    expect: (s, st) => Object.keys(st.r).length === 7 && Object.values(st.r).every(Boolean) &&
      s.log.filter((l) => /3 games were ordered in the last 5 minutes/.test(l.msg)).length === 4,
  },

  // Steam on "Only list": Epic is claimed, Steam's game is listed and its page never opened, until "Claim now".
  listonly: {
    stores: ['epic', 'steam'],
    settings: { epicPace: false, listOnly: { steam: true } },
    async routes(ctx, st) { await scenarios.steam.routes(ctx, st); await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      const opened = () => st.hits.filter((h) => h.includes('/app/1234') || h.includes('/freelicense/')).length;
      const s = await sw.evaluate(() => chrome.storage.local.get(null));
      st.epicOnly = Object.keys(s.claimed || {}).join() === 'epic:hollow-lantern';
      st.untouched = opened() === 0 && !s.attempts?.['steam:1234'] && s.games.steam.some((g) => g.key === 'steam:1234' && g.status === 'available') && s.storeStatus.steam?.status === 'ok';
      st.owned = false; // the two mocks share it, and Epic's order set it
      await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:claim', key: 'steam:1234' }));
      await waitIdle();
    },
    expect: (s, st) => st.epicOnly && st.untouched && s.claimed['steam:1234']?.how === 'claimed' && s.settings.listOnly.steam === true,
  },

  // The mystery game announced for tomorrow gets its own check, which looks at Epic only.
  epicunlock: {
    stores: ['epic', 'steam'],
    settings: { epicPace: false, autoClaim: false, interval: 'weekly' },
    async routes(ctx, st) { await scenarios.steam.routes(ctx, st); await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      const alarm = (name) => sw.evaluate((n) => chrome.alarms.get(n), name);
      const clear = (name) => sw.evaluate((n) => chrome.alarms.clear(n), name);
      const count = (re) => st.hits.filter((h) => re.test(h)).length;
      const lists = () => [count(/freeGamesPromotions/), count(/search\/results/)];
      const lastRun = (r) => sw.evaluate((v) => chrome.storage.local.set({ lastRun: v }), r);
      const fire = async (name) => {
        await sw.evaluate((n) => chrome.alarms.create(n, { when: Date.now() }), name);
        await new Promise((r) => setTimeout(r, 3000));
        await waitIdle();
      };
      const set = async (change) => {
        await page.evaluate(async (c) => {
          const { settings } = await chrome.storage.local.get('settings');
          await chrome.runtime.sendMessage({ type: 'fgc:saveSettings', settings: { ...settings, ...c, stores: { ...settings.stores, ...c.stores } } });
        }, change);
      };
      const inTime = (a) => !!a && a.scheduledTime >= Date.parse(iso(1)) + 2 * 60_000 && a.scheduledTime <= Date.parse(iso(1)) + 10 * 60_000;
      const r = (st.r = {});
      r.planned = inTime(await alarm('fgc-unlock'));

      // A check has just run: put off, not dropped.
      const before = lists();
      await fire('fgc-unlock');
      const off = await alarm('fgc-unlock');
      r.putOff = String(lists()) === String(before) && off?.scheduledTime > Date.now() + 5 * 60_000 && off.scheduledTime <= Date.now() + 10 * 60_000;

      await lastRun({ at: Date.now() - 36e5, trigger: 'manual' });
      await fire('fgc-unlock');
      const after = lists();
      r.epicOnly = after[0] === before[0] + 1 && after[1] === before[1];
      r.plannedAgain = inTime(await alarm('fgc-unlock'));

      // Epic can't be read when the game starts: looked for again in an hour.
      const { games } = await sw.evaluate(() => chrome.storage.local.get('games'));
      const started = { ...games, epic: games.epic.map((g) => (g.status === 'upcoming' ? { ...g, startDate: iso(-1 / 24) } : g)) };
      await sw.evaluate((g) => chrome.storage.local.set({ games: g }), started);
      await lastRun({ at: Date.now() - 36e5, trigger: 'manual' });
      st.down = true;
      await fire('fgc-unlock');
      st.down = false;
      const again = (await alarm('fgc-unlock'))?.scheduledTime - Date.now();
      r.triedAgain = again > 50 * 60_000 && again <= 60 * 60_000;
      await sw.evaluate((g) => chrome.storage.local.set({ games: g }), games);

      // The weekly check comes right after it: later, not next week.
      await clear('fgc-soon');
      await fire('fgc-check');
      r.weeklyKept = lists()[1] === before[1] && (await alarm('fgc-soon'))?.scheduledTime > Date.now();

      await set({ interval: 'manual' });
      r.noneOnManual = !(await alarm('fgc-unlock'));
      await set({ interval: 'daily' });
      r.backOnDaily = inTime(await alarm('fgc-unlock'));
      await set({ stores: { epic: false } });
      r.noneWithoutEpic = !(await alarm('fgc-unlock'));
      console.log('unlock:', JSON.stringify(r));
    },
    expect: (s, st) => Object.keys(st.r).length === 9 && Object.values(st.r).every(Boolean) &&
      s.log.some((l) => l.msg === 'Checking Epic: an announced free game has started'),
  },

  // Signed out of Epic: nothing is ordered, and the notification says how to stay signed in.
  epicloggedout: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, loggedOut: true }); },
    async during(ctx, st, sw) {
      await sw.evaluate(() => {
        const create = chrome.notifications.create.bind(chrome.notifications);
        self.__notes = {};
        chrome.notifications.create = (id, o) => { self.__notes[id] = o.message; return create(id, o); };
      });
    },
    async after(page, sw, st) { st.notes = await sw.evaluate(() => self.__notes); },
    expect: (s, st) => s.storeStatus.epic?.status === 'notLoggedIn' && !Object.keys(s.claimed || {}).length &&
      st.pageLoads === 2 && !st.hits.some((h) => /purchase|checkout|ordered/.test(h)) && /Click to sign in\. Signed out often\? Tick “Remember me”/.test(st.notes['fgc-login-epic']),
  },

  // Signed out, with the option on: the one account Epic's sign-in page offers is clicked, then the game claimed.
  epicremembered: {
    stores: ['epic'],
    settings: { epicPace: false, epicRememberedAccount: true },
    async routes(ctx, st) { st.accounts = 1; await epicRoutes(ctx, st, { paid: false, loggedOut: true }); },
    expect: (s, st) => st.picked === 1 && s.claimed['epic:hollow-lantern']?.how === 'claimed' && !s.log.some((l) => /Testperson/.test(l.msg)),
  },
  // Two accounts, or only a password field: nothing is clicked.
  epicrememberedtwo: {
    stores: ['epic'],
    settings: { epicPace: false, epicRememberedAccount: true },
    async routes(ctx, st) { st.accounts = 2; await epicRoutes(ctx, st, { paid: false, loggedOut: true }); },
    expect: (s, st) => !st.picked && s.storeStatus.epic?.status === 'notLoggedIn' && !Object.keys(s.claimed || {}).length && st.signInPages === 1,
  },

  // Add-ons at 100% off: only with the option, on their own page, and without in-game money.
  epicaddons: {
    stores: ['epic'],
    settings: { epicAddons: true, epicSales: false, autoClaim: false },
    async routes(ctx, st) {
      const offer = (title, offerType, category, price) => ({
        title, id: title, namespace: 'nsx', offerType, categories: [{ path: 'addons' }, { path: category }], description: '', keyImages: [],
        price: { totalPrice: { discountPrice: 0, originalPrice: price } },
        offerMappings: [{ pageSlug: `train--${title.toLowerCase()}`, pageType: 'offer' }], catalogNs: { mappings: [{ pageSlug: 'train', pageType: 'productHome' }] },
      });
      st.sales = [offer('Pack', 'DLC', 'addons/durable', 599), offer('Coins', 'DLC', 'addons/consumable', 499), offer('Always', 'DLC', 'addons/durable', 0),
        { ...offer('Base', 'BASE_GAME', 'games', 999), offerMappings: [] }];
      await epicRoutes(ctx, st, { paid: false });
    },
    expect: (s) => s.games.epic.filter((g) => g.kind !== 'weekly' && g.status === 'available').map((g) => g.url).join() === 'https://store.epicgames.com/en-US/p/train--pack',
  },

  // "Not free" was about an earlier giveaway: the same game in a new one is claimed by itself.
  epicreturns: {
    stores: ['epic'],
    settings: { epicPace: false },
    async before(sw) {
      await sw.evaluate(() => chrome.storage.local.set({ attempts: { 'epic:hollow-lantern': { count: 3, at: Date.now() - 36e5, status: 'notFree', message: '', ends: '2026-06-04T15:00:00.000Z' } } }));
    },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },

  // No connection: said in the popup, and that store is checked again a quarter of an hour later, once.
  epicoffline: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { st.down = true; await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      const get = () => sw.evaluate(async () => ({ ...(await chrome.storage.local.get(null)), alarm: await chrome.alarms.get('fgc-retry') }));
      const ring = async () => {
        await sw.evaluate(async () => {
          const { lastRun } = await chrome.storage.local.get('lastRun');
          await chrome.storage.local.set({ lastRun: { ...lastRun, at: Date.now() - 9e5 } });
          await chrome.alarms.create('fgc-retry', { when: Date.now() });
        });
        await new Promise((r) => setTimeout(r, 1500));
        await waitIdle();
      };
      st.first = await get();
      st.line = await page.locator('#gameSections .problem').textContent();
      await ring();
      st.second = await get();
      st.down = false;
      await sw.evaluate(() => chrome.storage.local.set({ retryStores: ['epic'] }));
      await ring();
    },
    expect: (s, st) => st.first.storeStatus.epic.reason === 'unreachable' && st.first.alarm.scheduledTime > Date.now() && /^Couldn't reach Epic /.test(st.line) &&
      st.second.lastRun.trigger === 'fgc-retry' && !st.second.alarm && s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },

  // Epic's error page in front of the game: loaded again, without asking for you.
  epicerrorpage: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, gateOnce: 'This content is currently unavailable. Try again later.' }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && !s.log.some((l) => /needs you/.test(l.msg)),
  },

  // The checkout shows the normal price for a moment, and "Pay Now", before the discount arrives.
  epicslowprice: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, slowPrice: true }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && !st.paidClicks,
  },

  // Another account in the same store: the game is claimed again, and the history keeps both.
  otheraccount: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      st.owned = false;
      st.reply = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:otherAccount', store: 'epic' }));
      await waitIdle();
    },
    expect: (s, st) => st.reply.ok && Object.keys(s.claimed).length === 2 && s.claimed['epic:hollow-lantern']?.how === 'claimed' &&
      Object.keys(s.claimed).some((k) => /^epic:hollow-lantern@\d+$/.test(k)) && st.hits.filter((h) => h.endsWith('/__fgc/ordered')).length === 2,
  },

  // A game in its last free day: one reminder, and none for a game announced as new just now.
  ending: {
    stores: ['epic'],
    settings: { autoClaim: false, notifyNew: true },
    async routes(ctx, st) { st.ends = 0.5; await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      const ids = () => sw.evaluate(async () => Object.keys(await chrome.notifications.getAll()));
      const again = async (change) => {
        await sw.evaluate(async (c) => { await chrome.notifications.clear('fgc-ending'); await chrome.storage.local.set(c); }, change);
        await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:runNow' }));
        await waitIdle();
        return (await ids()).includes('fgc-ending');
      };
      st.shown = [(await ids()).includes('fgc-ending'), await again({}), await again({ reminded: {}, seen: { 'epic:other': 1 } }), await again({ reminded: {}, ignored: { 'epic:hollow-lantern': true } })];
    },
    // the first check, the same game again, announced as new by the same check, ignored
    expect: (s, st) => console.log('reminders:', st.shown.join()) || st.shown.join() === 'true,false,false,false',
  },

  // Epic in Japanese (signed-in accounts get the account's language).
  epicja: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, ja: true }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  epicjapaid: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, ja: true }); },
    expect: (s) => !s.claimed?.['epic:hollow-lantern'] && s.attempts['epic:hollow-lantern']?.status === 'notFree' && /¥2,050/.test(s.attempts['epic:hollow-lantern']?.message || ''),
  },

  // Epic's page as it was until October 2026: its own container, and a checkout on www.epicgames.com.
  epicoldlayout: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, oldLayout: true }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && st.hits.some((h) => h.endsWith('/store/purchase')),
  },
  // Epic in Arabic and in Thai, claimed when free…
  epicar: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: AR }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && s.claimed['epic:hollow-lantern'].verified === true,
  },
  epicth: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: TH }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && st.accepted === 1,
  },
  // …and never ordered with a price, whether or not we know the word for "Total".
  ...Object.fromEntries([
    ['epicarpaid', () => AR], ['epicarnototal', () => ({ ...AR, total: 'Zorbl' })],
    ['epicthpaid', () => ({ ...TH, ask: null })], ['epicthnototal', () => ({ ...TH, ask: null, total: 'Zorbl' })],
  ].map(([name, words]) => [name, {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: words() }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && !st.ordered && st.hits.some((h) => h.endsWith('/checkout')) &&
      (/nototal$/.test(name) ? /nothing was ordered/ : /Not free for you/).test(s.attempts['epic:hollow-lantern']?.message || ''),
  }])),
  // A price whose label and order button we don't know, next to a dialog with an "Accept" we do: not answered.
  ...Object.fromEntries([['ja', '承諾'], ['pl', 'Zaakceptuj'], ['th', 'ตอบรับ']].map(([name, accept]) => [`epicunknownpaid${name}`, {
    stores: ['epic'],
    settings: { epicPace: false },
    maxWait: 35_000,
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { get: 'Get', add: 'Zorbl', total: 'Blirp', price: '20,00 €', ask: ['Frumm', accept] } }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && !st.ordered && !st.accepted && st.hits.some((h) => h.endsWith('/checkout')),
  }])),
  // The EU's right-of-withdrawal confirmation after the order, for a German account.
  epicde: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: DE }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && st.accepted === 1,
  },
  // The same confirmation while the order shows a price: never answered.
  epicdepaid: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: DE }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && s.attempts['epic:hollow-lantern']?.status === 'notFree' && !st.accepted && !st.ordered,
  },
  // A paid order whose "Total" label we don't know: the order button alone is enough not to answer.
  epicdenototal: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { ...DE, add: 'Bestellung aufgeben', total: 'Unbekannt' } }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && s.attempts['epic:hollow-lantern']?.status === 'notFree' && !st.accepted && !st.ordered,
  },
  // The same with "Add to Library": the price is there, but no word for "Total" that we know.
  epicaddnototal: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { ...DE, total: 'Unbekannt', ask: null } }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && /nothing was ordered/.test(s.attempts['epic:hollow-lantern']?.message || '') && !st.ordered,
  },
  // Half price, and a tax of zero: an amount of zero alone doesn't make an order free.
  epicaddhalf: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { ...DE, total: 'Unbekannt', price: '20,00 €', ask: null, rows: [['Preis', '40,00 €'], ['Rabatt', '-20,00 €'], ['Steuer', '0,00 €']] } }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && /nothing was ordered/.test(s.attempts['epic:hollow-lantern']?.message || '') && !st.ordered,
  },
  // Free, with a word for "Total" that we don't know: the discount takes off the whole price.
  epicfreenototal: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { ...DE, total: 'Unbekannt', free: '0,00 €', ask: null, rows: [['Preis', '19,99 €'], ['Rabatt', '-19,99 €']] } }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  // A checkout with no money anywhere: free, once it has stayed that way for a few seconds.
  epicnomoney: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { ...DE, total: 'Unbekannt', free: '-', ask: null } }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  // The price is split over elements, which must not look like a checkout without money.
  epicsplitprice: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { ...DE, total: 'Unbekannt', price: '<i>€</i><b>19</b><sup>99</sup>', ask: null } }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && /nothing was ordered/.test(s.attempts['epic:hollow-lantern']?.message || '') && !st.ordered,
  },
  // Epic's page for free orders as it was on 31 December 2026: no "Total", only "$0.00". The account
  // name, the IP address and the names of other games hold numbers that aren't prices.
  epicfreepage: {
    stores: ['epic'],
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { add: 'Add to library', page: '$0.00' } }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  // The same page with a price in any way of writing it: never ordered.
  ...Object.fromEntries([['usd', '$19.99'], ['code', 'USD 20'], ['after', '20 PLN'], ['rupiah', 'Rp 75.000'], ['won', '₩21,000'], ['split', '<i>$</i><b>19</b><sup>99</sup>'], ['kr', '199 kr']].map(([name, price]) => [`epicfreepage${name}`, {
    stores: ['epic'],
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { add: 'Add to library', page: price } }); },
    expect: (s, st) => !s.claimed['epic:hollow-lantern'] && !st.hits.some((h) => h.endsWith('/__fgc/ordered')) && ['error', 'notFree'].includes(s.attempts['epic:hollow-lantern']?.status),
  }])),
  // A game whose name is only a number ("20"): that number is still seen in its price.
  ...Object.fromEntries([['dot', '20', '$20.00'], ['whole', '20', '₩20'], ['part', '9', '$9.99'], ['split', '19', '<i>$</i><b>19</b>']].map(([name, title, page]) => [`epicnumbertitle${name}`, {
    stores: ['epic'],
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, title, local: { add: 'Add to library', page } }); },
    expect: (s, st) => !s.claimed['epic:hollow-lantern'] && !st.hits.some((h) => h.endsWith('/__fgc/ordered')) && ['error', 'notFree'].includes(s.attempts['epic:hollow-lantern']?.status),
  }])),
  // A free game with a number at the end of its name, right before the amount: "Lantern 2" and "0,00 €" isn't 20,00 €.
  epictitlenumber: {
    stores: ['epic'],
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, title: 'Hollow Lantern 2', local: { add: 'Add to library', page: '0,00 €' } }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  // The price only shows up after the button: not ordered in between.
  epiclateprice: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { ...DE, total: 'Unbekannt', ask: null, late: 3000 } }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && /nothing was ordered/.test(s.attempts['epic:hollow-lantern']?.message || '') && !st.ordered,
  },
  // "Device not supported" (Mac, Linux) on the page itself, in French. The cookie banner stays the user's.
  epicfrdevice: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: FR }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && st.accepted === 1 && !st.cookies,
  },
  // A region gate in Spanish: "unavailable", and the user isn't asked.
  epicesgate: {
    stores: ['epic'],
    settings: { epicPace: false },
    maxWait: 60_000,
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, gate: 'Este contenido no está disponible en tu región.' }); },
    expect: (s, st) => s.attempts['epic:hollow-lantern']?.status === 'unavailable' && /region/.test(s.attempts['epic:hollow-lantern'].message) && !s.log.some((l) => /needs you/.test(l.msg)),
  },
  // An age gate that mentions the region still asks the user.
  epicagegate: {
    stores: ['epic'],
    settings: { epicPace: false },
    maxWait: 30_000,
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, gate: 'Dieses Spiel ist in deiner Region ab 18 Jahren. Inhalte sind nicht für alle geeignet.' }); },
    expect: (s, st) => !s.attempts?.['epic:hollow-lantern'] && s.log.some((l) => /needs you: epicGate/.test(l.msg)),
  },
  // Two games, the first with an age check: the second is claimed before the user is asked, and the
  // first shows "Needs you" meanwhile. Only the user's answer (the test's click) opens it.
  epicagelater: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, ageFirst: true }); },
    async during(ctx, st, sw) {
      const popup = ctx.pages().find((p) => p.url().endsWith('/popup/popup.html'));
      const badge = popup.locator('.game', { hasText: 'Gated Grove' }).locator('.badge');
      while (!st.done) {
        const { log = [], attempts = {} } = await sw.evaluate(() => chrome.storage.local.get(['log', 'attempts']));
        const a = attempts['epic:gated-grove'];
        if (a) st.attempt ||= a;
        if (a && !st.badge) {
          const shown = await badge.textContent({ timeout: 1000 }).catch(() => '');
          if (shown === 'Needs you') st.badge = shown;
        }
        const page = ctx.pages().find((p) => p.url().includes('/p/gated-grove'));
        if (page && !st.answered && log.some((l) => /needs you: epicGate/.test(l.msg))) {
          st.answered = true;
          st.orderedBefore = st.owned;
          await page.click('#answer');
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    },
    expect: (s, st) => st.orderedBefore && st.badge === 'Needs you' && st.attempt.status === 'needsAttention' && st.attempt.count === 0 &&
      st.ageAnswers === 1 && s.log.filter((l) => /needs you/.test(l.msg)).length === 1 && !s.log.some((l) => /failed/.test(l.msg)) &&
      s.claimed['epic:hollow-lantern']?.how === 'claimed' && s.claimed['epic:gated-grove']?.how === 'claimed' && !Object.keys(s.attempts).length,
  },
  // Epic's checkout ends on a message, with no order button at all (seen in the wild with exactly these
  // two buttons): said within half a minute, without pressing either.
  epicended: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { ended: { text: 'Something went wrong. Testperson, IP 10.20.30.40' } } }); },
    expect: (s, st) => !s.claimed?.['epic:hollow-lantern'] && s.attempts['epic:hollow-lantern']?.status === 'error' &&
      /ended the checkout without an order/.test(s.attempts['epic:hollow-lantern'].message) && !st.ordered && !st.accepted && secondsAfterGet(s) < 30 &&
      s.log.some((l) => /Continue browsing, TRY AGAIN/.test(l.msg)) && !/Testperson|10\.20/.test(JSON.stringify(s.log)),
  },
  // The same page saying why: the region won't change by trying again.
  epicendedregion: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { ended: { text: "Sorry, this product isn't available in your region." } } }); },
    expect: (s, st) => s.attempts['epic:hollow-lantern']?.status === 'unavailable' && /region/.test(s.attempts['epic:hollow-lantern'].message) && !st.ordered && !st.accepted,
  },
  // "Continue browsing" for a moment, then a slow page: the order button after 20 s is still pressed.
  epicendedslow: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { ended: { text: 'One moment', hide: 10_000, show: 14_000, order: 20_000 } } }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && !st.accepted,
  },
  // A captcha on top of such a page: the time it takes doesn't count.
  epicendedcaptcha: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { ended: { text: 'One moment', captcha: [5000, 17_000], order: 23_000 } } }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && !st.accepted,
  },
  // A finished order can have that button too, in a page whose words we don't know: not a failure.
  epicendedafter: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { ended: { text: '', order: 0, after: 22_000 } } }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && !st.accepted && !s.log.some((l) => /without an order/.test(l.msg)),
  },
  // Epic's English page translated to Traditional Chinese by the browser: claimed when free…
  epictranslated: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: { get: '取得', add: '加入資料庫', page: '$0.00' } }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  // …and never ordered when there's a price.
  epictranslatedpaid: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true, local: { get: '取得', add: '加入資料庫', page: '$19.99' } }); },
    expect: (s, st) => !s.claimed['epic:hollow-lantern'] && !st.ordered && /nothing was ordered/.test(s.attempts['epic:hollow-lantern']?.message || ''),
  },
  // A confirmation nobody knows: not clicked, and the log names its buttons, but no account or card.
  epicunknown: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, local: UNKNOWN }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && !st.accepted &&
      s.log.some((l) => l.msg === '[epic] still waiting, buttons shown: Add to Library, Zorbl') && !/Testperson|4242/.test(JSON.stringify(s.log)),
  },

  // Epic says "Thanks for your order", but the game never shows in the library: not claimed, retried later.
  epicunconfirmed: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, neverOwned: true }); },
    expect: (s) => !s.claimed?.['epic:hollow-lantern'] && s.attempts['epic:hollow-lantern']?.status === 'unconfirmed' && s.attempts['epic:hollow-lantern'].count === 1,
  },

  epicpaid: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: true }); },
    expect: (s) => !s.claimed['epic:hollow-lantern'] && s.attempts['epic:hollow-lantern']?.status === 'notFree',
  },

  // Default install: automatic claiming is off. The check only lists, and asks; "Turn on" claims.
  askauto: {
    stores: ['epic'],
    newDefaults: true,
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      await waitIdle();
      const s1 = await sw.evaluate(() => chrome.storage.local.get(null));
      st.before = { pending: s1.autoClaimAsk?.pending?.count, claimed: Object.keys(s1.claimed || {}).length, autoClaim: s1.settings.autoClaim };
      await page.reload();
      st.card = await page.getByRole('region', { name: 'Claim free games automatically?' }).waitFor({ timeout: 10000 }).then(() => true, () => false);
      await page.getByRole('button', { name: 'Turn on and claim now' }).click();
      await waitIdle();
    },
    expect: (s, st) =>
      st.before.pending === 1 && st.before.claimed === 0 && st.before.autoClaim === false && st.card &&
      s.settings.autoClaim === true && !s.autoClaimAsk.pending && s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },

  // "Don't ask again": no card after later checks either.
  asknever: {
    stores: ['epic'],
    newDefaults: true,
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      await waitIdle();
      await page.reload();
      await page.getByRole('button', { name: "Don't ask again" }).click();
      st.note = await page.getByRole('status').textContent();
      await page.click('#runBtn');
      await waitIdle();
      await page.reload();
      await page.locator('#gameSections .group').first().waitFor({ timeout: 10000 }); // the popup has rendered
      await page.waitForTimeout(500);
      st.cardAfter = await page.getByRole('region', { name: 'Claim free games automatically?' }).count();
    },
    expect: (s, st) =>
      s.autoClaimAsk.never === true && !s.autoClaimAsk.pending && st.cardAfter === 0 && /won't ask again/.test(st.note) &&
      s.settings.autoClaim === false && !s.claimed?.['epic:hollow-lantern'],
  },

  gog: {
    stores: ['gog'],
    async routes(ctx, st) {
      st.claimed = false;
      const state = {
        'https://www.gog.com/v1/pages/home?locale=en': { body: { sections: [{ sectionType: 'GIVEAWAY_SECTION', sectionId: 'g1' }] } },
        'https://www.gog.com/v1/pages/home/sections/g1?locale=en': { body: { properties: { endDate: iso(3), product: { id: 777, slug: 'quiet_harbor', title: 'Quiet Harbor', coverHorizontal: '' } } } },
      };
      await ctx.route(/gog\.com/, async (route) => {
        const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
        if (u.host === 'catalog.gog.com') return route.fulfill({ json: { products: [] } });
        if (u.pathname === '/en/' || u.pathname === '/en') return route.fulfill(html(`<script id="gogcom-store-state" type="application/json">${JSON.stringify(state)}</script>`));
        if (u.pathname === '/giveaway/status') return st.noStatus && st.claimed ? route.fulfill({ status: 404, json: {} }) : route.fulfill({ json: { isClaimed: st.claimed } });
        if (u.pathname === '/giveaway/claim') { st.claimed = true; return route.fulfill({ json: {} }); }
        if (u.pathname.startsWith('/user/data/games')) return route.fulfill({ json: { owned: st.claimed ? [777] : [] } });
        if (u.pathname.startsWith('/en/game/quiet_harbor')) return route.fulfill(html('<h1>Quiet Harbor</h1>'));
        return route.fulfill({ status: 404, body: '' });
      });
    },
    expect: (s) => s.claimed['gog:giveaway:quiet_harbor']?.how === 'claimed' && s.claimed['gog:giveaway:quiet_harbor'].verified === true,
  },
  // GOG's giveaway status can't be read after the claim (404, as when the giveaway just ended): the claim stands, marked unchecked.
  gognostatus: {
    stores: ['gog'],
    async routes(ctx, st) { await scenarios.gog.routes(ctx, st); st.noStatus = true; },
    expect: (s) => s.claimed['gog:giveaway:quiet_harbor']?.how === 'claimed' && s.claimed['gog:giveaway:quiet_harbor'].verified === false,
  },


  // Prime: a GOG code, and two games for Epic, whose account isn't linked at first. One tab asks for
  // the link; once it's linked, "Check now" claims both. Microsoft isn't switched on: only a line in the log.
  primelink: {
    stores: ['prime'],
    settings: { primeRedeemGog: false, primeDestinations: { aga: true, epic: true, gog: true, microsoft: false, legacy: false } },
    async routes(ctx, st) {
      st.pressed = [];
      const games = [['Paper Harbor', 'epic'], ['Tin Meadow', 'epic'], ['Salt Road', 'gog'], ['Glass Orchard', 'microsoft']];
      const slug = ([title, dest]) => `${title.toLowerCase().replace(' ', '-')}-${dest}`;
      await ctx.route(/luna\.amazon\.com/, async (route) => {
        const u = new URL(route.request().url());
        if (u.pathname === '/graphql') {
          return route.fulfill({ json: { data: {
            currentUser: { isSignedIn: true, isAmazonPrime: true, isTwitchPrime: false },
            games: { items: games.map((g) => ({
              id: slug(g), isDirectEntitlement: false,
              assets: { title: g[0], externalClaimLink: `https://gaming.amazon.com/${slug(g)}/dp/item.${slug(g)}?ref_=x`, cardMedia: null },
              offers: [{ startTime: iso(-1), endTime: iso(9), offerSelfConnection: { eligibility: { offerState: 'LIVE', isClaimed: false, canClaim: true } } }],
            })) },
          } } });
        }
        const press = u.searchParams.get('press');
        if (press) { st.pressed.push(press); return route.fulfill({ status: 204, body: '' }); }
        const game = games.find((g) => u.pathname.includes(`/claims/${slug(g)}/dp/`));
        if (!game) return route.fulfill(html('<input name="csrf-key" value="k"><div id="root"><h1>Claims</h1></div>'));
        return route.fulfill(html(`<input name="csrf-key" value="k"><div id="root"><h1>${game[0]}</h1>
          <button data-a-target="buy-box_call-to-action">Obtenir le jeu</button>
          <h2>Compte de jeu</h2>${game[1] === 'epic' && !st.linked ? '<button data-a-target="LinkAccountButton">Associer</button>' : ''}<div id="more"></div></div>
          <script>document.querySelector('[data-a-target="buy-box_call-to-action"]').onclick = async () => {
            await fetch('/x?press=${slug(game)}');
            if (${game[1] === 'epic' && !st.linked}) document.getElementById('more').innerHTML = '<div role="dialog"><h1>Associez votre compte</h1><button data-a-target="LinkAccountButton">Associer</button></div>';
            else {
              history.pushState(0, '', location.pathname.replace(/\\/$/, '') + '/details');
              if (${game[1] === 'gog'}) document.getElementById('more').innerHTML = '<input value="AB12CD34EF56GH78IJ">';
            }
          }</script>`));
      });
    },
    async after(page, sw, st, waitIdle) {
      const get = () => sw.evaluate(() => chrome.storage.local.get(null));
      const how = (s, title) => Object.values(s.claimed).find((c) => c.title === title)?.how || Object.values(s.games.prime).filter((g) => g.title === title).map((g) => s.attempts[g.key]?.status)[0];
      const r = (st.r = {});
      const first = await get();
      r.asksOnce = st.pressed.filter((p) => p.endsWith('-epic')).length === 1 && how(first, 'Paper Harbor') === 'linkRequired' && how(first, 'Tin Meadow') === 'linkRequired';
      r.code = how(first, 'Salt Road') === 'claimed' && Object.values(first.codes || {}).some((c) => c.code === 'AB12CD34EF56GH78IJ');
      r.codeNotLogged = !JSON.stringify(first.log).includes('AB12CD34EF56GH78IJ');
      r.saysNotChosen = !how(first, 'Glass Orchard') && first.log.some((l) => /1 not claimed: they go to Microsoft/.test(l.msg));
      st.linked = true;
      await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:runNow' }));
      await waitIdle();
      const linked = await get();
      r.claimedAfterLinking = how(linked, 'Paper Harbor') === 'claimed' && how(linked, 'Tin Meadow') === 'claimed';
      console.log('prime:', JSON.stringify(r), JSON.stringify(st.pressed), linked.log.map((l) => l.msg).join(' / '));
    },
    expect: (s, st) => Object.keys(st.r).length === 5 && Object.values(st.r).every(Boolean),
  },

  indiegala: {
    stores: ['indiegala'],
    async routes(ctx, st) {
      const uuid = '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b';
      await ctx.route(/indiegala\.com/, async (route) => {
        const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
        if (u.pathname === '/') {
          return route.fulfill(html(`<div class="products-col"><div class="products-col-inner">
            <a class="fit-click" href="/lantern-keeper"></a>
            <img data-img-src="https://www.indiegalacdn.com/imgs/devs/freebies/products/${uuid}/prodmain.jpg">
            <div class="product-title">Lantern Keeper</div></div></div>`));
        }
        if (u.pathname === '/lantern-keeper') {
          if (st.loggedOut) return route.fulfill(html(`<script>const userIsLogged = false</script><div class="header-top-user"><div class="header-top-notlogged"><a href="/login">Login</a></div></div><h1>Lantern Keeper</h1><a class="developer-product-download-button-login" href="#">ADD TO LIBRARY</a>`));
          if (st.mixed) return route.fulfill(html(`<script>const userIsLogged = true</script><div class="header-top-user"><a class="header-top-logged">me</a></div>
            <input type="hidden" name="csrfmiddlewaretoken" value="tok123"><h1>Lantern Keeper</h1><a class="developer-product-download-button-login" href="#">ADD TO LIBRARY</a>`));
          return route.fulfill(html(`<div class="header-top-user"><a class="header-top-logged">me</a></div>
            <input type="hidden" name="csrfmiddlewaretoken" value="tok123"><h1>Lantern Keeper</h1>`));
        }
        if (u.pathname === `/developers/ajax/add-to-library/${uuid}/lantern-keeper/freebies` && req.method() === 'POST') {
          st.csrf = req.headers()['x-csrftoken'];
          return route.fulfill({ json: { status: 'ok' } });
        }
        return route.fulfill({ status: 404, body: '' });
      });
    },
    expect: (s, st) => s.claimed['indiegala:lantern-keeper']?.how === 'claimed' && st.csrf === 'tok123',
  },

  // Same, but the user clicks while a check is still running (Fab after IndieGala): queued.
  reloginbusy: {
    stores: ['indiegala', 'fab'],
    settings: { autoClaim: true },
    async routes(ctx, st) { await scenarios.indiegala.routes(ctx, st); await fabRoutes(ctx, st, { paid: false }); st.loggedOut = true; },
    maxWait: 1,
    async after(page, sw, st, waitIdle) {
      const t0 = Date.now();
      while (Date.now() - t0 < 60000) {
        const { log = [] } = await sw.evaluate(() => chrome.storage.local.get('log'));
        if (log.some((l) => /\[indiegala\] not logged in/.test(l.msg))) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      st.loggedOut = false;
      st.reply = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'fgc:loggedIn', store: 'indiegala' }));
      await waitIdle();
    },
    expect: (s, st) => st.reply?.queued === true && s.claimed['indiegala:lantern-keeper']?.how === 'claimed' && s.claimed[`fab:${FAB_ID}`]?.how === 'claimed',
  },

  // Not logged in first; the user logs in and clicks "I've logged in, continue" (idle case).
  relogin: {
    stores: ['indiegala'],
    settings: { autoClaim: true },
    async routes(ctx, st) { st.loggedOut = true; await scenarios.indiegala.routes(ctx, st); st.loggedOut = true; },
    async after(page, sw, st, waitIdle) {
      const s1 = await sw.evaluate(() => chrome.storage.local.get(null));
      st.firstStatus = s1.storeStatus.indiegala?.status;
      st.loggedOut = false; // the user logs in on the site
      await page.reload();
      const btn = page.getByRole('button', { name: "I've logged in, continue" });
      st.buttonShown = await btn.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
      const h = await btn.elementHandle();
      await h.click();
      await new Promise((r) => setTimeout(r, 300));
      st.buttonText = await h.textContent().catch(() => '(re-rendered)');
      await waitIdle();
    },
    expect: (s, st) => st.firstStatus === 'notLoggedIn' && st.buttonShown && s.claimed['indiegala:lantern-keeper']?.how === 'claimed',
  },

  fab: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.clicked && st.lang === 'en' && !/lang=/.test(s.claimed[`fab:${FAB_ID}`].url),
  },

  fabeula: {
    stores: ['fab'],
    settings: { fabAcceptEula: true },
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, eula: true }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.eula && st.clicked,
  },

  fabeula2: {
    stores: ['fab'],
    settings: { fabAcceptEula: true },
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, eula: 'fabkit' }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.eula && st.clicked && !st.news,
  },

  fabeulaoff: {
    stores: ['fab'],
    maxWait: 30000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, eula: true }); },
    async probe(ctx, st) {
      const p = ctx.pages().find((x) => x.url().includes('/listings/'));
      st.boxTicked = p ? await p.evaluate(() => document.getElementById('req')?.checked) : 'no tab';
      st.title = p ? await p.title() : '';
    },
    expect: (s, st) => !st.eula && st.boxTicked === false && /^⚠/.test(st.title) && s.log.some((l) => /asks you to accept/.test(l.msg)),
  },

  // The EU's right of withdrawal after "Add to library": answered, in both frames, also when the
  // order page stays behind it and when the box isn't marked as a dialog.
  ...Object.fromEntries([['', {}], ['behind', { behind: true }], ['plain', { plain: true }], ['epic', { host: 'epichost' }]].map(([name, { host, ...ask }]) => [`fabwithdrawal${name}`, {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, eula: host, ask: { text: WITHDRAWAL, ...ask } }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.accepted === 1 && st.clicks === 1,
  }])),
  // Words that only look like a currency's code are no price.
  fabnoprice: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, ask: { text: WITHDRAWAL, footer: 'Error 404 Try again. UE 5.4 Ron', behind: true } }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.accepted === 1,
  },
  // The same question next to a price, in any way of writing it: not answered, and said at once.
  ...Object.fromEntries([['usd', '$9.99'], ['after', '20 US$'], ['code', '20 PLN'], ['code2', '1 234 UAH']].map(([name, price]) => [`fabwithdrawalpaid${name}`, {
    stores: ['fab'],
    maxWait: 45_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, ask: { text: WITHDRAWAL, price } }); },
    expect: (s, st) => !s.claimed[`fab:${FAB_ID}`] && s.attempts[`fab:${FAB_ID}`]?.status === 'notFree' && st.clicks === 1 && !st.accepted,
  }])),
  // Another question, one with a checkbox, the right only named elsewhere on the page, and the question
  // before any order of ours: the user's to answer.
  ...Object.fromEntries([
    ['other', { text: 'Share your library with the seller?' }],
    ['box', { text: WITHDRAWAL, checkbox: true }],
    ['elsewhere', { text: 'Share your library with the seller?', footer: WITHDRAWAL, behind: true }],
    ['early', { text: WITHDRAWAL, early: true, order: 'Zorbl' }],
  ].map(([name, ask]) => [`fabask${name}`, {
    stores: ['fab'],
    maxWait: 30_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, ask }); },
    expect: (s, st) => !s.claimed?.[`fab:${FAB_ID}`] && !st.accepted && st.asked && (name === 'early' ? !st.clicks : st.clicks >= 1),
  }])),
  // Price, order button and question in words we don't know: nothing is pressed.
  fabunknown: {
    stores: ['fab'],
    maxWait: 30_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, ask: { text: 'Zorbl frumm', early: true, label: 'Blirp', order: 'Zorbl', page: 'Blirp 20 Quux' } }); },
    expect: (s, st) => !s.claimed?.[`fab:${FAB_ID}`] && st.asked && !st.clicks && !st.accepted,
  },

  // The checkout closes without an order: said after half a minute, and Buy now isn't pressed again.
  fabcloses: {
    stores: ['fab'],
    maxWait: 80_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, closes: {} }); },
    expect: (s, st) => !s.claimed[`fab:${FAB_ID}`] && /closed its checkout/.test(s.attempts[`fab:${FAB_ID}`]?.message || '') && st.clicks === 1 &&
      st.hits.filter((h) => h.endsWith('/payment/web/purchase')).length === 1,
  },
  // It closes, but the asset is in the library by then: claimed.
  fabclosesowned: {
    stores: ['fab'],
    maxWait: 80_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, closes: { owned: true } }); },
    expect: (s) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed',
  },
  // It is away for 15 s and comes back: the claim goes on.
  fabblinks: {
    stores: ['fab'],
    maxWait: 80_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, closes: { back: 15_000 } }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.hits.filter((h) => h.endsWith('/payment/web/purchase')).length === 2,
  },

  fabepichost: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, eula: 'epichost' }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.clicked,
  },

  // Which licence is taken. `licences`: what each one shows; `got`: the one the order was for (null: none).
  ...Object.fromEntries([
    // As before the setting: Personal is preselected and free, so the picker stays shut.
    ['', { got: 'Personal', opened: 0, said: /taking the Personal licence/ }],
    ['pro', { want: 'professional', got: 'Professional', said: /taking the Professional licence/ }],
    ['propaid', { want: 'professional', pro: '$49.99', got: 'Personal', said: /Professional licence can't be had for free here: taking the Personal one/ }],
    ['prooff', { want: 'professional', off: 'Professional', got: 'Personal', said: /Professional licence can't be had for free here: taking the Personal one/ }],
    ['promissing', { want: 'professional', pro: null, got: 'Personal', said: /no Professional licence found here: taking the Personal one/ }],
    ['proback', { want: 'professional', back: true, got: 'Personal', said: /went back from the Professional licence: taking the Personal one/ }],
    ['probackpaid', { want: 'professional', personal: '$9.99', back: true, got: null, fails: /isn't shown as free/ }],
    ['paid', { personal: '$9.99', got: 'Professional', said: /Personal licence can't be had for free here: taking the Professional one/ }],
    ['preset', { preset: 'Professional', got: 'Personal', said: /taking the Personal licence/ }],
    ['none', { personal: '$9.99', pro: '$49.99', got: null, fails: /isn't shown as free/ }],
    ['noneold', { old: true, personal: '$9.99', pro: '$49.99', got: null, fails: /isn't shown as free/ }],
    ['old', { old: true, got: 'Personal', said: /taking the Personal licence/ }],
    ['oldpro', { old: true, want: 'professional', got: 'Professional', said: /taking the Professional licence/ }],
    ['oldpropaid', { old: true, want: 'professional', pro: '$49.99', got: 'Personal', said: /no free Professional licence found here: taking the Personal one/ }],
  ].map(([name, { want, got, said, fails, opened, ...licences }]) => [`fablicence${name}`, {
    stores: ['fab'],
    settings: want ? { fabLicence: want } : {},
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, licences }); },
    expect: (s, st) => (got
      ? s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && st.licence === got && st.clicked && s.log.some((l) => said.test(l.msg))
      : !s.claimed[`fab:${FAB_ID}`] && !st.licence && !st.clicked && fails.test(s.attempts[`fab:${FAB_ID}`]?.message || '')) &&
      (opened === undefined || (st.opened || 0) === opened),
  }])),

  fabowneddata: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, owned: 'data' }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'owned' && !st.clicked,
  },

  fabownedpage: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, owned: 'page' }); },
    expect: (s, st) => s.claimed[`fab:${FAB_ID}`]?.how === 'owned' && !st.clicked,
  },

  fabtwo: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, two: true }); },
    expect: (s, st) => {
      const at = s.log.filter((l) => /claimed: /.test(l.msg)).map((l) => l.at);
      st.gap = at.length === 2 ? Math.round((at[1] - at[0]) / 1000) : null;
      return s.claimed[`fab:${FAB_ID}`]?.how === 'claimed' && s.claimed[`fab:${FAB_ID2}`]?.how === 'claimed' && st.gap >= 10;
    },
  },

  closetab: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, stall: true }); },
    async during(ctx, st) {
      for (let i = 0; i < 60; i++) {
        const p = ctx.pages().find((x) => x.url().includes('/listings/'));
        if (p) { await new Promise((r) => setTimeout(r, 4000)); await p.close(); st.closed = true; return; }
        await new Promise((r) => setTimeout(r, 500));
      }
    },
    expect: (s, st) => st.closed && !s.attempts[`fab:${FAB_ID}`] && s.log.some((l) => /you closed the tab/.test(l.msg)),
  },

  epicbase: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, base: true }); },
    expect: (s) => s.attempts['epic:hollow-lantern']?.status === 'unavailable' && /base game/.test(s.attempts['epic:hollow-lantern']?.message),
  },

  // The minimum price in Settings.
  epicfilters: {
    stores: ['epic'],
    settings: { minPrice: 25 },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); },
    async after(page, sw, st, waitIdle) {
      // Below the minimum price: listed as skipped, with the reason, and no claim tab.
      st.skipped = await page.locator('.game', { hasText: 'Hollow Lantern' }).textContent();
      st.opened = st.hits.some((h) => h.includes('/p/hollow-lantern'));
      st.badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
      // A lower minimum counts at once.
      await page.click('.tabs button[data-tab="settings"]');
      await page.locator('#minPrice').fill('15');
      await page.locator('#minPrice').blur();
      await page.waitForTimeout(700);
      await page.click('.tabs button[data-tab="games"]');
      st.waiting = await page.locator('.game', { hasText: 'Hollow Lantern' }).textContent();
      await page.click('#runBtn');
      await waitIdle();
    },
    expect: (s, st) =>
      /Skipped/.test(st.skipped) && /Normally costs \$19\.99/.test(st.skipped) && !st.opened && st.badge === '' && !/Skipped/.test(st.waiting) &&
      s.log.some((l) => l.msg === '[epic] 1 skipped by your price and rating filters') &&
      s.settings.minPrice === 15 && s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  // Fab's prices come from a page script.
  fabfilters: {
    stores: ['fab'],
    settings: { fabAcceptEula: true, minPrice: 15 },
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, two: true }); },
    expect: (s, st) =>
      s.games.fab.map((g) => g.worth).join() === '9.99,17.49' && s.log.some((l) => /^\[fab\] 1 skipped by your/.test(l.msg)) &&
      !st.hits.some((h) => h === `GET www.fab.com/listings/${FAB_ID}`) && st.hits.some((h) => h === `GET www.fab.com/listings/${FAB_ID2}`),
  },
  // Not sold in this country: listed, but no claim tab opens and no attempt is used up.
  // The country Epic answers must not be saved anywhere.
  epicregion: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, region: { country: 'QZ', blocked: ['DE', 'QZ'] } }); },
    expect: (s, st) =>
      s.games.epic.some((g) => g.key === 'epic:hollow-lantern' && g.regionLocked === true && /region/.test(g.note)) &&
      !s.claimed?.['epic:hollow-lantern'] && !s.attempts?.['epic:hollow-lantern'] &&
      !st.hits.some((h) => h.includes('/p/hollow-lantern')) &&
      s.log.some((l) => /skipped "Hollow Lantern": not sold in your region/.test(l.msg)) && !JSON.stringify(s).includes('QZ'),
  },

  // Blocked in other countries only: claimed as usual.
  epicregionok: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, region: { country: 'QZ', blocked: ['DE', 'RU'] } }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && st.hits.some((h) => h.includes('/id/api/location')) &&
      !s.log.some((l) => /region check/.test(l.msg)),
  },

  // The country lookup fails: the claim goes ahead, as before, and the log says why.
  epicregionunknown: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, region: { country: null, blocked: ['DE', 'QZ'] } }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && st.hits.some((h) => h.includes('/id/api/location')) &&
      s.log.some((l) => /region check skipped: www\.epicgames\.com answered HTTP 503/.test(l.msg)),
  },

  // Cloudflare's full-page check, with a translated title, in place of the game's page. It needs
  // the user, looks finished for a moment, then reloads into the store: the claim starts again there.
  epiccloudflare: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, cloudflare: true }); },
    during: (ctx, st, sw) => watchBanner(ctx, st, sw),
    expect: (s, st) => bannerOk(s, st) && st.cfPassed === true,
  },

  // A check that comes back every time: given up after three, and the store's next game isn't tried.
  epiccheckloop: {
    stores: ['epic'],
    settings: { epicPace: false },
    maxWait: 150_000,
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, cloudflare: true, cfLoop: true }); },
    expect: (s, st) =>
      s.attempts['epic:hollow-lantern']?.status === 'needsAttention' && /keeps coming back/.test(s.attempts['epic:hollow-lantern'].message) &&
      s.log.filter((l) => /needs you: captcha/.test(l.msg)).length === 3 && !st.hits.some((h) => h.endsWith('/p/second-lantern')) &&
      s.log.some((l) => /The other stores go on/.test(l.msg)) && s.log.some((l) => /^Check finished/.test(l.msg)),
  },

  // A captcha inside Epic's checkout frame: the bar shows on the page around it, and goes away after.
  epicframecaptcha: {
    stores: ['epic'],
    settings: { epicPace: false },
    maxWait: 600_000,
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, frameCaptcha: Number(process.env.FGC_CAPTCHA_MS) || 19_000 }); },
    during: (ctx, st, sw) => watchBanner(ctx, st, sw),
    expect: (s, st) => bannerOk(s, st) && st.bannerGone === true,
  },

  // Pressing the order button brings up a captcha; solved, the order needs a few seconds. Pressing
  // again in that time would start it over: seen on Fab in December 2026.
  epicorderafter: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false }); await orderAfterCaptcha(ctx, st, /epicgames\.com\/checkout/); },
    expect: (s, st) => st.presses === 1 && s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },
  faborderafter: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false }); await orderAfterCaptcha(ctx, st, /fab\.com\/payment\/web\/purchase/); },
    expect: (s, st) => st.presses === 1 && Object.values(s.claimed).some((c) => c.store === 'fab' && c.how === 'claimed'),
  },

  // Fab says the order failed, inside its checkout or on the page around it: reported, not waited out.
  faborderfailed: {
    stores: ['fab'],
    maxWait: 80_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false }); await failingOrder(ctx, st, false); },
    expect: (s, st) => st.presses === 2 && Object.values(s.attempts).some((a) => a.status === 'error' && /couldn't process the order/.test(a.message)),
  },
  faborderfailedoutside: {
    stores: ['fab'],
    maxWait: 80_000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false }); await failingOrder(ctx, st, true); },
    expect: (s, st) => st.presses === 2 && Object.values(s.attempts).some((a) => a.status === 'error' && /couldn't process the order/.test(a.message)),
  },

  // Both in one claim: the second check asks for the user again.
  epictwochecks: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, cloudflare: true, frameCaptcha: 19_000 }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && ['needs you: captcha', 'thanks, carrying on'].every((t) => s.log.filter((l) => l.msg.includes(t)).length === 2),
  },

  fabrotation: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, pricedData: true }); },
    expect: (s, st) => s.attempts[`fab:${FAB_ID}`]?.status === 'error' && s.attempts[`fab:${FAB_ID}`]?.count === 1 && !st.clicked,
  },

  fabcaptcha: {
    stores: ['fab'],
    maxWait: 75000,
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, captcha: true }); },
    async probe(ctx, st) {
      const p = ctx.pages().find((x) => x.url().includes('/listings/'));
      st.title = p ? await p.title() : '';
    },
    expect: (s, st) => (st.clicks || 0) <= 2 && (st.clicks || 0) >= 1 && /^⚠/.test(st.title) && s.log.some((l) => /security check \(hCaptcha\)/.test(l.msg)),
  },

  fabgreyed: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: false, greyed: true }); },
    expect: (s) => /greyed out/.test(s.attempts[`fab:${FAB_ID}`]?.message || ''),
  },

  epicflip: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, flip: true }); },
    expect: (s) => s.claimed['epic:hollow-lantern']?.how === 'claimed',
  },

  // Signed out at first, signed in once the page is loaded again: claimed, and loaded again only once.
  epicrenews: {
    stores: ['epic'],
    settings: { epicPace: false },
    async routes(ctx, st) { await epicRoutes(ctx, st, { paid: false, renews: true }); },
    expect: (s, st) => s.claimed['epic:hollow-lantern']?.how === 'claimed' && s.storeStatus.epic?.status !== 'notLoggedIn' &&
      s.log.filter((l) => /loading it once more/.test(l.msg)).length === 1,
  },

  igmixed: {
    stores: ['indiegala'],
    async routes(ctx, st) { await scenarios.indiegala.routes(ctx, st); st.mixed = true; },
    expect: (s, st) => s.claimed['indiegala:lantern-keeper']?.how === 'claimed',
  },

  // Store lists are looked up at the same time; claims still happen one by one.
  parallel: {
    stores: ['steam', 'gog', 'indiegala'],
    async routes(ctx, st) {
      await scenarios.steam.routes(ctx, st);
      await scenarios.gog.routes(ctx, st);
      await scenarios.indiegala.routes(ctx, st);
      st.first = {};
      // Registered last, so it runs first: note when each store is first contacted, slow
      // every answer down, then hand over to the store's own mock.
      await ctx.route(/steampowered\.com|gog\.com|indiegala\.com/, async (route) => {
        const host = new URL(route.request().url()).host.replace(/^.*?(steampowered|gog|indiegala).*$/, '$1');
        st.first[host] ??= Date.now();
        await new Promise((r) => setTimeout(r, 1500));
        return route.fallback();
      });
    },
    expect: (s, st) => {
      const t = Object.values(st.first);
      st.spread = t.length === 3 ? Math.max(...t) - Math.min(...t) : null;
      return t.length === 3 && st.spread < 1000
        && s.claimed['steam:1234']?.how === 'claimed' && s.claimed['indiegala:lantern-keeper']?.how === 'claimed'
        && Object.keys(s.claimed).some((k) => k.startsWith('gog:'));
    },
  },

  // The claim tab's first load is cancelled and the tab is left blank (what a slow
  // machine can do): the extension sends it to the store again and claims.
  blanktab: {
    stores: ['steam'],
    async routes(ctx, st) {
      await scenarios.steam.routes(ctx, st);
      // Cancelled before the page exists, so its script never runs, however slow the machine is.
      await ctx.route(/steampowered\.com\/app\/1234/, (route) => {
        if (st.blanked || route.request().resourceType() !== 'document') return route.fallback();
        st.blanked = true;
        return route.abort('aborted');
      });
    },
    expect: (s, st) => st.blanked && s.claimed['steam:1234']?.how === 'claimed',
  },

  // Every store's list shows as soon as it's found, before that store's turn to claim.
  earlylists: {
    stores: ['steam', 'gog', 'indiegala'],
    async routes(ctx, st) {
      await scenarios.steam.routes(ctx, st);
      await scenarios.gog.routes(ctx, st);
      await scenarios.indiegala.routes(ctx, st);
    },
    async during(ctx, st, sw) {
      // At the moment Steam (first in line) starts claiming, what does the popup have?
      for (let i = 0; i < 200 && !st.snapshot; i++) {
        const { log = [], games = {} } = await sw.evaluate(() => chrome.storage.local.get(['log', 'games']));
        if (log.some((l) => /claiming "Pixel Orchard"/.test(l.msg))) {
          st.snapshot = Object.fromEntries(Object.entries(games).map(([k, v]) => [k, v.length]));
        }
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    expect: (s, st) => st.snapshot?.gog > 0 && st.snapshot?.indiegala > 0
      && s.claimed['steam:1234']?.how === 'claimed' && s.claimed['indiegala:lantern-keeper']?.how === 'claimed'
      && Object.keys(s.claimed).some((k) => k.startsWith('gog:')),
  },

  fabpaid: {
    stores: ['fab'],
    async routes(ctx, st) { await fabRoutes(ctx, st, { paid: true }); },
    expect: (s, st) => !s.claimed[`fab:${FAB_ID}`] && s.attempts[`fab:${FAB_ID}`]?.status === 'notFree' && !st.clicked,
  },
};

const FAB_ID = 'b8f645bf-b94b-4fcb-b83f-e9a1dd0b5bbe';
const FAB_ID2 = 'd998e898-995e-4287-a765-7f60df233438';
/** A checkout whose order button brings up a captcha for 22 s, and that is done 4 s after it. */
async function orderAfterCaptcha(ctx, st, purchase) {
  st.presses = 0;
  await ctx.route(/hcaptcha\.com/, (r) => r.fulfill(html('captcha')));
  await ctx.route(/__fgc\/pressed/, (r) => { st.presses++; return r.fulfill({ status: 204, body: '' }); });
  await ctx.route(purchase, (r) => r.fulfill(html(`<h2>Checkout</h2><p>This is free.</p>
    <div class="order-summary"><span>Total</span><span>$0.00</span></div><button id="po">Add to Library</button>
    <script>
      let timer;
      document.getElementById('po').onclick = () => {
        fetch('/__fgc/pressed');
        clearTimeout(timer);
        document.getElementById('hc')?.remove();
        const f = document.createElement('iframe');
        f.id = 'hc'; f.src = 'https://newassets.hcaptcha.com/captcha/v1/abc'; f.style = 'width:300px;height:300px';
        document.body.append(f);
        timer = setTimeout(() => { f.remove(); timer = setTimeout(() => {
          fetch('/__fgc/ordered');
          document.body.innerHTML = '<h1>Thanks for your order!</h1>'; parent.postMessage('done', '*');
        }, 4000); }, 22000);
      };
    </script>`)));
}

/** Fab's checkout, where every order fails with a message there or on the page around it. */
async function failingOrder(ctx, st, outside) {
  st.presses = 0;
  await ctx.route(/__fgc\/pressed/, (r) => { st.presses++; return r.fulfill({ status: 204, body: '' }); });
  await ctx.route(/fab\.com\/payment\/web\/purchase/, (r) => r.fulfill(html(`<h2>Checkout</h2><p>This is free.</p><button id="po">Add to Library</button>
    <script>document.getElementById('po').onclick = () => { fetch('/__fgc/pressed'); setTimeout(() => {
      const d = (${outside} ? parent : window).document; const m = d.createElement('div');
      m.textContent = 'An error occurred while trying to process your request. Please check your network connection and try again.';
      d.body.append(m);
    }, 800); };</script>`)));
}

/** Fab's checkout with a question after the order button (`early`: from the start). Accepting it finishes the order. */
function askingCheckout({ text, behind, plain, price = '', checkbox, footer = '', early, label = 'I accept', order = 'Add to library', page = 'This is free. Add it to your library to get started.' }) {
  return `<div id="page"><p>${page}</p><button id="po">${order}</button></div><footer>${footer}</footer><script>
    const ask = () => {
      fetch('/asked');
      ${behind || early ? '' : "document.getElementById('page').remove();"}
      const d = document.createElement('div');
      ${plain ? '' : "d.setAttribute('role', 'dialog');"}
      d.innerHTML = ${JSON.stringify(`<div><p>${text}</p>${price && `<p>Blirp ${price}</p>`}${checkbox ? '<label><input type="checkbox"> Yes</label>' : ''}</div><div><button>Cancel</button><button id="yes">${label}</button></div>`)};
      document.body.append(d);
      document.getElementById('yes').onclick = () => { fetch('/accepted');
        setTimeout(() => { document.body.innerHTML = '<h2>It&rsquo;s all yours</h2><p>Thanks for your purchase!</p>'; }, 600); };
    };
    document.getElementById('po').onclick = () => { fetch('/clicked'); if (!document.getElementById('yes')) ask(); };
    if (${!!early}) ask();
  </script>`;
}

/**
 * Fab's choice of licence. Only its button was seen live (#license-select, "Personal · Free*"): the list
 * it opens is a guess (a listbox), and so are the prices in it. `old`: radio buttons instead.
 * `back`: after Professional is picked, it goes back to Personal, as users have reported.
 */
function fabLicences({ personal = '<s>$9.99</s> Free* -100%', pro = '<s>$49.99</s> Free* -100%', preset = 'Personal', off = '', back, old }) {
  const all = [['Personal', personal], ['Professional', pro]].filter(([, price]) => price);
  if (old) {
    return `<fieldset>${all.map(([name, price]) => `<label><input type="radio" name="licence" value="${name}"> ${name} ${price}</label>`).join('')}</fieldset>
      <script>window.licence = () => document.querySelector('[name="licence"]:checked')?.value;</script>`;
  }
  return `<button id="license-select" aria-haspopup="listbox" aria-expanded="false"></button><div id="list"></div><script>{
    const all = ${JSON.stringify(Object.fromEntries(all))}, button = document.getElementById('license-select'), list = document.getElementById('list');
    let now;
    const show = (name) => { now = name; button.innerHTML = name.toUpperCase() + ' ' + all[name]; list.innerHTML = ''; button.setAttribute('aria-expanded', 'false'); };
    show('${preset}');
    window.licence = () => now;
    button.onclick = () => {
      if (list.innerHTML) return show(now);
      fetch('/picker-opened');
      button.setAttribute('aria-expanded', 'true');
      list.innerHTML = '<ul role="listbox">' + Object.keys(all).map((n) => '<li role="option" data-n="' + n + '"' + (n === '${off}' ? ' aria-disabled="true"' : '') + '><b>' + n + '</b> ' + all[n] + '</li>').join('') + '</ul>';
      for (const o of list.querySelectorAll('li')) o.onclick = () => { show(o.dataset.n); if (${!!back} && o.dataset.n === 'Professional') setTimeout(() => show('Personal'), 300); };
    };
  }</script>`;
}

async function fabRoutes(ctx, st, { paid, eula, owned, two, stall, pricedData, captcha, greyed, ask, closes, licences }) {
  st.clicked = false;
  const pre = (o) => `<script id="js-json-data-prefetched-data" type="application/json">${JSON.stringify(o)}</script>`;
  const me = { '/i/users/me': { isAnonymous: false } };
  await ctx.route(/hcaptcha\.com/, (r) => r.fulfill(html('captcha')));
  await ctx.route(/fab\.com|epicgames\.com/, async (route) => {
    const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
    if (u.pathname.startsWith('/listings/')) st.lang = u.searchParams.get('lang');
    if (u.host === 'www.fab.com' && u.pathname === '/limited-time-free') {
      return route.fulfill(html(`${pre({ ...me, '/i/blades/free_content_blade': { tiles: [{ listing: {
        uid: FAB_ID, title: 'VLGS 2D Sidescroller Framework', thumbnails: [],
        licenses: [{ name: 'Personal', priceTier: { currencyCode: 'USD', price: 9.99, discountedPrice: 0, discountEndDate: iso(8) } }] } },
        ...(two ? [{ listing: { uid: FAB_ID2, title: 'Frostscape', thumbnails: [],
          licenses: [{ name: 'Personal', priceTier: { currencyCode: 'USD', price: 17.49, discountedPrice: 0, discountEndDate: iso(8) } }] } }] : [])] } })}<h1>Limited-Time Free</h1>`));
    }
    if (u.host === 'www.fab.com' && /^\/i\/listings\/[0-9a-f-]{36}\/prices-infos$/.test(u.pathname)) {
      return route.fulfill({ json: { offers: [{ price: 9.99, discountedPrice: pricedData ? 9.99 : 0 }] } });
    }
    if (u.host === 'www.fab.com' && u.pathname === `/i/users/me/listings-states/${FAB_ID}`) {
      if (owned === 'data' || (closes?.owned && st.clicks)) return route.fulfill({ json: { acquired: true, wishlisted: false } });
      return route.fulfill({ status: 404, body: '' });
    }
    if (u.host === 'www.fab.com' && u.pathname === `/listings/${FAB_ID}` && owned === 'page') {
      return route.fulfill(html(`${pre(me)}<header><button aria-label="Profile"><svg></svg></button></header><main><h1>VLGS 2D Sidescroller Framework</h1>
        <aside><div><svg></svg><span>Saved in My Library</span></div><a href="#">View in Launcher</a><a href="/library">View in My Library</a><button aria-label="Share"><svg></svg></button></aside></main>`));
    }
    if (u.host === 'www.fab.com' && /^\/listings\/[0-9a-f-]{36}$/.test(u.pathname)) {
      return route.fulfill(html(`${pre(me)}<header><button aria-label="Profile">B</button></header><main><h1>${u.pathname.includes(FAB_ID2) ? 'Frostscape' : 'VLGS 2D Sidescroller Framework'}</h1></main>
        <aside>${licences ? fabLicences(licences) : '<button id="license-select" aria-haspopup="listbox">PERSONAL <s>$9.99</s> Free* -100%</button>'}
        <button id="buy" disabled>Buy now</button><button disabled>Add to cart</button></aside><div id="modal"></div>
        <script>
          const b = document.getElementById('buy');
          setTimeout(() => { b.disabled = ${greyed ? 'true' : 'false'}; }, 900);
          const STALL = ${stall ? 'true' : 'false'};
          const openCheckout = () => { const f = document.createElement('iframe');
            f.src = ${JSON.stringify(eula === 'epichost' ? 'https://www.epicgames.com/purchase?fab=1' : '/payment/web/purchase?offers=1-ns-off')}; f.style.width = '600px'; f.style.height = '400px';
            document.getElementById('modal').append(f); };
          window.closeCheckout = () => { document.querySelector('#modal iframe').remove(); if (${closes?.back || 0}) setTimeout(openCheckout, ${closes?.back || 0}); };
          b.onclick = () => {
            if (STALL) return;
            if (window.licence) fetch('/ordered?licence=' + window.licence());
            if (!${eula && eula !== 'epichost' ? 'true' : 'false'} || localStorage.eulaOk) return openCheckout();
            if (${eula === 'fabkit' ? 'true' : 'false'}) {
              const d = document.createElement('dialog');
              d.innerHTML = '<div class="fabkit-Stack"><div class="fabkit-Checkbox-root"><span class="box"><input type="checkbox" id="req" style="position:absolute;opacity:0;width:1px;height:1px"></span>' +
                '<label for="req" class="fabkit-Checkbox-label"><span>I have read and agree to the Fab </span><a href="#">End User License Agreement</a> *</label></div>' +
                '<div class="fabkit-Checkbox-root"><span class="box"><input type="checkbox" id="news" style="position:absolute;opacity:0;width:1px;height:1px"></span><label for="news">Send me news, surveys and offers from Fab</label></div>' +
                '<div><button>Cancel</button><button id="acc" aria-disabled="true">Accept</button></div></div>';
              document.body.append(d); d.showModal();
              const req = d.querySelector('#req'), acc = d.querySelector('#acc');
              req.onchange = () => acc.setAttribute('aria-disabled', String(!req.checked));
              acc.onclick = () => { if (acc.getAttribute('aria-disabled') === 'true') return;
                window.__news = d.querySelector('#news').checked; fetch(d.querySelector('#news').checked ? '/news-ticked' : '/x');
                d.close(); d.remove(); localStorage.eulaOk = '1'; fetch('/eula-accepted'); openCheckout(); };
              return;
            }
            const d = document.createElement('div'); d.setAttribute('role', 'dialog');
            d.innerHTML = '<label><input type="checkbox" id="req"> I have read and agree to the Fab <a href="#">End User License Agreement</a> *</label>' +
              '<label><input type="checkbox" id="news"> Send me news, surveys and offers from Fab</label>' +
              '<button>Cancel</button><button id="acc" disabled>Accept</button>';
            document.body.append(d);
            const req = d.querySelector('#req'), acc = d.querySelector('#acc');
            req.onchange = () => { acc.disabled = !req.checked; };
            acc.onclick = () => { window.__news = d.querySelector('#news').checked; d.remove(); localStorage.eulaOk = '1'; fetch('/eula-accepted'); openCheckout(); };
          };
        </script>`));
    }
    if ((u.host === 'www.epicgames.com' && u.pathname === '/purchase') || (u.host === 'www.fab.com' && u.pathname === '/payment/web/purchase')) {
      if (ask) return route.fulfill(html(askingCheckout(ask)));
      if (closes && !st.clicks) {
        return route.fulfill(html(`<p>This is free.</p><button id="po">Add to library</button><script>document.getElementById('po').onclick = async () => {
          await fetch('/clicked'); parent.closeCheckout(); };</script>`));
      }
      const body = paid
        ? `<div role="dialog"><p>VLGS 2D Sidescroller Framework</p><p>Total $9.99</p><button id="po">Add to library</button></div>`
        : `<div role="dialog"><p>VLGS 2D Sidescroller Framework — $0.00</p><p>This is free. Add it to your library to get started.</p><button id="po">Add to library</button></div>`;
      return route.fulfill(html(`${body}<script>document.getElementById('po').onclick = () => { fetch('/clicked');
        if (${captcha ? 'true' : 'false'}) { const f = parent.document.createElement('iframe'); f.src = 'https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=challenge';
          f.style.cssText = 'width:1px;height:1px;opacity:0'; parent.document.body.append(f); return; }
        setTimeout(() => { document.body.innerHTML = '<h2>It&rsquo;s all yours</h2><p>Thanks for your purchase!</p>'; }, 600); };</script>`));
    }
    if (u.pathname === '/clicked') { st.clicked = true; st.clicks = (st.clicks || 0) + 1; return route.fulfill({ body: '' }); }
    if (u.pathname === '/ordered') { st.licence = u.searchParams.get('licence'); return route.fulfill({ body: '' }); }
    if (u.pathname === '/picker-opened') { st.opened = (st.opened || 0) + 1; return route.fulfill({ body: '' }); }
    if (u.pathname === '/accepted') { st.accepted = (st.accepted || 0) + 1; return route.fulfill({ body: '' }); }
    if (u.pathname === '/asked') { st.asked = true; return route.fulfill({ body: '' }); }
    if (u.pathname === '/eula-accepted') { st.eula = true; return route.fulfill({ body: '' }); }
    if (u.pathname === '/news-ticked') { st.news = true; return route.fulfill({ body: '' }); }
    if (u.pathname === '/ticked-early') { st.tickedEarly = true; return route.fulfill({ body: '' }); }
    return route.fulfill({ status: 404, body: '' });
  });
}

/** IndieGala with one freebie (listed only) and the wheel on its showcase page. */
async function wheelRoutes(ctx, st) {
  await ctx.route(/indiegala\.com/, async (route) => {
    const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
    if (u.host === 'freebies.indiegala.com' && u.pathname === '/') {
      return route.fulfill(html('<div class="products-col"><div class="products-col-inner"><a class="fit-click" href="/lantern-keeper"></a><div class="product-title">Lantern Keeper</div></div></div>'));
    }
    if (u.pathname === '/ajax/fortune-wheel-redeem') {
      st.spins = (st.spins || 0) + 1;
      if (st.refuse) return route.fulfill({ status: 500, body: '' });
      st.used = true;
      return route.fulfill({ json: { status: 'ok' } });
    }
    if (u.pathname === '/showcase') {
      return route.fulfill(html(`<div id="main-menu-user"><div class="${st.loggedOut ? 'notlogged' : 'logged'}">me</div></div>
        <li class="menu-fortune-wheel">${st.used ? 'Wheel of Fortune' : '<a href="#">Wheel of Fortune ready!</a>'}</li><div id="w"></div>
        ${st.used ? '' : `<script>setTimeout(() => {
          w.innerHTML = '<div class="fortune-wheel-outer"><button>Spin</button><div class="fortune-wheel-results"><h5></h5></div></div>';
          w.querySelector('button').onclick = () => {
            fetch('/ajax/fortune-wheel-redeem', { method: 'POST' });
            w.querySelector('.fortune-wheel-results').innerHTML = '<h5>Congrats!</h5><h4>You win:10 GalaSilver</h4>';
            setTimeout(() => { document.querySelector('.menu-fortune-wheel').textContent = 'Wheel of Fortune'; }, 2000);
          };
        }, 1000);</script>`}`));
    }
    return route.fulfill({ status: 404, body: '' });
  });
}

/** STOVE's search and a game page with its order window, as seen live (Dec 2026). */
async function stoveRoutes(ctx, st, o = {}) {
  const answer = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'stove-search.json'), 'utf8'));
  const day = 86_400_000;
  answer.value.contents = answer.value.contents.filter((p) => p.product_no === 900001).slice(0, 1);
  for (const p of answer.value.contents) p.amount.discount_period = { start: Date.now() - day, end: Date.now() + day };
  st.owned = !!o.owned;
  st.orders = 0;
  await ctx.route(/onstove\.com/, (route) => {
    const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
    if (u.host === 'api.onstove.com') {
      st.nation = req.headers()['x-nation'];
      if (req.headers().cookie) st.leaked = true;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
    }
    if (u.pathname === '/__fgc/order') {
      st.orders++;
      st.pressedBy = u.searchParams.get('by');
      st.boxes = u.searchParams.get('boxes');
      if (!o.lost) st.owned = true;
      return route.fulfill({ status: 204, body: '' });
    }
    if (u.pathname.includes('/cart')) st.cart = true;
    if (u.pathname !== '/en/games/900001') return route.fulfill({ status: 404, body: '' });
    return route.fulfill(html(`<title>Sample Quest Discount | 100% Off | STOVE</title>
      <script type="application/ld+json">{"@type":"Product","name":"Sample Quest","offers":{"@type":"Offer","price":0,"priceCurrency":"USD"}}</script>
      <div id="gnb"></div><p>Its bonus chapter is not available in your region.</p>
      <a href="/en/games/5"><span><span>In Library</span></span> Some other game</a>
      <aside><div id="tag"></div><h2>Sample Quest</h2><s>$4.99</s> 100% <b>$0.00</b><div id="cta"></div></aside><div id="modal"></div>
      <script>
        const $ = (id) => document.getElementById(id);
        let by = 'extension';
        setTimeout(() => {
          $('gnb').innerHTML = ${o.loggedOut ? `'<button class="$gnb-user-button-login" style="display:none"><span>Log In</span></button>'` : `'<button id="gnb-user-menu-button-target">me</button>'`};
          ${st.owned
            ? `$('tag').innerHTML = '<span class="badge"><span> In Library </span></span>'; $('cta').innerHTML = '<button>Play</button>';`
            : `$('cta').innerHTML = '<button type="button"><span> Buy Now </span></button><button type="button"><span> Cart </span></button>';
               $('cta').children[0].onclick = open; $('cta').children[1].onclick = () => fetch('/en/cart/add');`}
        }, 1200);
        function open() {
          setTimeout(() => {
            $('modal').innerHTML = \`<div class="window"><div><h3>Order/Payment</h3><input id="buy-now-max-discount" type="checkbox" disabled>
              <p>${o.inOrder || 'Sample Quest'}</p> $0.00 <s>$4.99</s></div>
              <div><dl><dt>Product Price</dt> <dd>$4.99</dd></dl><dl><dt>Final Payment Amount</dt> <dd>${o.total || '$0.00'}</dd></dl>
              ${o.consent ? '<label><input type="checkbox" class="c"> I agree to the terms of use</label><label><input type="checkbox" class="c"> I agree that my personal data goes to a third party</label>' : ''}
              <p>I have reviewed and agree to <a href="#">the notes</a> and order details.</p>
              <button type="button" id="buy"><span> ${o.button || 'Purchase $0.00'} </span></button></div></div>\`;
            $('buy').onclick = () => {
              const boxes = [...document.querySelectorAll('.c')].map((c) => c.checked).join();
              fetch('/__fgc/order?by=' + by + '&boxes=' + boxes).then(() => { $('modal').innerHTML = ''; });
            };
            ${o.userPresses ? `setTimeout(() => { by = 'user'; $('buy')?.click(); }, ${o.userPresses});` : ''}
          }, 700);
        }
      </script>`));
  });
}

/** (No redirects in mocks: the browser would follow them to the real site.)
 *  itch.io's sales list and one creator's game, purchase and download pages. */
async function itchRoutes(ctx, st, o = {}) {
  st.end = new Date(Date.now() + 5 * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
  st.owned = !!o.owned;
  const game = 'https://paper-owl.itch.io/lantern-bay';
  const data = () => `<script>init({"id":101,"min_price":499,"actual_price":${o.price ?? 0}});</script>`;
  const panel = o.loggedOut ? '<div class="user_panel_widget"><a href="https://itch.io/login">Log in</a></div>' : '';
  const buy = `<a href="${game}/purchase" class="button buy_btn">Download or claim</a>`;
  await ctx.route(/itch\.(io|zone)/, async (route) => {
    const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
    if (u.host === 'itch.io' && req.headers().cookie) st.leaked = true;
    if (u.host === 'itch.io' && u.pathname === '/sales') {
      if (u.searchParams.has('page')) return route.fulfill(html('<p>No more</p>'));
      return route.fulfill(html(`<div data-game_id="101" class="game_cell"><a class="title game_link" href="${game}">Lantern Bay</a>
        <a class="price_tag meta_tag sale" title="Pay $0 or more for this game" href="/s/${o.sale || 9001}/winter-sale"><div class="price_value">$0</div><div class="sale_tag">-100%</div></a></div>`));
    }
    if (u.host === 'itch.io' && /^\/s\/\d+\/winter-sale$/.test(u.pathname)) {
      return route.fulfill(html(`<h1 class="promotion_title">Winter</h1><span class="percent_off">100%</span><span class="promotion_dates">ends <abbr>${st.end}</abbr></span>`));
    }
    if (u.host !== 'paper-owl.itch.io') return route.fulfill({ status: 404, body: '' });
    if (u.pathname === '/lantern-bay' && o.broken) return route.fulfill({ ...html('<h1>Too many requests</h1>'), status: 429 });
    if (u.pathname === '/lantern-bay') {
      const banner = st.owned ? '<div class="purchase_banner">You own this game <span class="ownership_reason">Claimed</span></div>' : '';
      return route.fulfill(html(`${panel}${banner}<h1>Lantern Bay</h1>${buy}${data()}`));
    }
    if (u.pathname === '/lantern-bay/purchase') {
      if (req.method() === 'POST') { st.paid = true; return route.fulfill(html('PAID')); }
      return route.fulfill(html(`<form class="buy_form" method="post" action="${game}/purchase" data-opts='{"logged_in":${!o.loggedOut}}'>
        <a href="" class="direct_download_btn" onclick="event.preventDefault();location.href='${game}/download/key123'">No thanks, just take me to the downloads</a>
        <input name="price" type="text" value="${o.box || '$0.00'}"><button type="button">$1.00</button><input type="email" name="email"><button type="submit">Pay with PayPal</button></form>${data()}`));
    }
    if (u.pathname === '/lantern-bay/claim-key') {
      st.claims = (st.claims || 0) + 1;
      if (!o.refuse) st.owned = true;
      return route.fulfill({ status: 204, body: '' });
    }
    if (u.pathname === '/lantern-bay/download/key123') {
      st.downloads = true;
      const box = st.owned || o.downloadOnly ? '' : `<div class="claim_to_download_box"><form method="post" action="${game}/claim-key?sig=x" onsubmit="event.preventDefault();fetch(this.action,{method:'POST'}).then(()=>location.reload())"><input type="hidden" name="csrf_token" value="t"><button class="button">${o.loggedOut ? 'Create account to claim' : 'Claim game'}</button></form></div>`;
      const flash = st.claims && !o.refuse && !o.noNotice ? '<div class="global_flash notice">The game is now linked to your account</div>' : '';
      return route.fulfill(html(`${panel}${flash}<h1>Download</h1>${box}`));
    }
    return route.fulfill({ status: 404, body: '' });
  });
}

/** Watches the game's tab for the "needs you" bar, and the notification that comes with it. */
async function watchBanner(ctx, st, sw) {
  while (!st.bannerGone) {
    await new Promise((r) => setTimeout(r, 400));
    const page = ctx.pages().find((p) => p.url().includes('/p/hollow-lantern'));
    try {
      const bar = await page.evaluate(() => {
        const host = document.getElementById('fgc-banner');
        return host && { text: host.shadowRoot.textContent, clicks: getComputedStyle(host).pointerEvents, title: document.title };
      });
      if (bar && !st.banner) {
        st.banner = bar;
        await new Promise((r) => setTimeout(r, 500));
        st.attnShown = Object.keys(await sw.evaluate(() => chrome.notifications.getAll())).some((n) => n.startsWith('fgc-attn-'));
      } else if (!bar && st.banner) {
        st.bannerGone = true;
        st.titleAfter = await page.title();
      }
    } catch {} // the tab isn't open yet, is reloading, or has closed
    if (st.done) return;
  }
}
const bannerOk = (s, st) =>
  s.claimed['epic:hollow-lantern']?.how === 'claimed' && !s.attempts?.['epic:hollow-lantern'] &&
  /security check on this page/.test(st.banner?.text || '') && st.banner.clicks === 'none' && /^⚠/.test(st.banner.title) &&
  st.attnShown === true && !/^⚠/.test(st.titleAfter || '') &&
  s.log.filter((l) => /needs you: captcha/.test(l.msg)).length === 1 && s.log.some((l) => /thanks, carrying on/.test(l.msg));

// Epic's pages in the account's language. `ask` is a confirmation in the checkout, `device` one on the page.
const DE = { get: 'Holen', add: 'Zur Bibliothek hinzufügen', total: 'Gesamt', free: 'Kostenlos', price: '19,99 €', ask: ['Abbrechen', 'Ich akzeptiere'] };
// Arabic and Thai with Epic's own words (docs/research/epic-labels.md). The word for "Total" is our guess.
// Arabic: the checkout says thanks, and the page around it stays as it was.
const AR = { get: 'اقتناء', owned: 'في المكتبة', add: 'أضف إلى المكتبة', total: 'الإجمالي', free: 'مجانية', price: '١٩٫٩٩ US$', thanks: 'شكرًا لك على طلبك.' };
const TH = { get: 'ดาวน์โหลด', owned: 'ในไลบรารี', add: 'เพิ่มไปยังไลบรารี', total: 'ยอดรวม', free: 'ฟรี', price: '฿599.00', ask: ['ยกเลิก', 'ตอบรับ'] };
const FR = { get: 'Obtenir', add: 'Ajouter à la bibliothèque', total: 'Total', free: 'Gratuit', price: '19,99 €', device: ['Annuler', 'Continuer'], cookies: 'Accepter' };
// The confirmation goes away by itself after a minute, as if the user had answered it.
const UNKNOWN = { get: 'Get', add: 'Add to Library', total: 'Total', free: 'Free', price: '$19.99', ask: ['Zorbl'], closes: 60_000 };

// How long the claim took from pressing Get to its last failure, by the activity log.
const secondsAfterGet = (s) => {
  const at = (re) => s.log.find((l) => re.test(l.msg))?.at;
  return Math.abs(at(/failed "/) - at(/clicking Get/)) / 1000;
};

async function epicRoutes(ctx, st, { paid, title = 'Hollow Lantern', local, gate, base, limit = false, limitLate = false, flip, ja, neverOwned, region, cloudflare, cfLoop, frameCaptcha, loggedOut, renews, oldLayout, gateOnce, slowPrice, ageFirst }) {
  st.owned = false;
  if (frameCaptcha || local?.ended?.captcha) await ctx.route(/hcaptcha\.com/, (r) => r.fulfill(html('captcha')));
  await ctx.route(/epicgames\.com/, async (route) => {
    const req = route.request(); const u = new URL(req.url()); st.hits.push(`${req.method()} ${u.host}${u.pathname}`);
    const isCheckout = u.pathname === (oldLayout ? '/store/purchase' : '/checkout');
    if (u.pathname.includes('freeGamesPromotions')) {
      if (st.down) return route.fulfill({ status: 503, body: '' });
      return route.fulfill({ json: { data: { Catalog: { searchStore: { elements: [...(ageFirst ? [{
        title: 'Gated Grove', id: 'off3', namespace: 'ns3', description: 'For adults.', offerType: 'BASE_GAME',
        price: { totalPrice: { discountPrice: 0, originalPrice: 999 } },
        catalogNs: { mappings: [{ pageSlug: 'gated-grove', pageType: 'productHome' }] },
        keyImages: [],
        promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: iso(-1), endDate: iso(6), discountSetting: { discountPercentage: 0 } }] }], upcomingPromotionalOffers: [] },
      }] : []), {
        title, id: 'off1', namespace: 'ns1', description: 'Drowned city.', offerType: 'BASE_GAME',
        price: { totalPrice: { discountPrice: 0, originalPrice: 1999 } },
        catalogNs: { mappings: [{ pageSlug: 'hollow-lantern', pageType: 'productHome' }] },
        keyImages: [{ type: 'OfferImageWide', url: 'https://cdn.invalid/img.jpg' }],
        promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: iso(-1), endDate: iso(st.ends || 5), discountSetting: { discountPercentage: 0 } }] }], upcomingPromotionalOffers: [] },
      }, ...(cfLoop ? [{
        title: 'Second Lantern', id: 'off2', namespace: 'ns2', description: 'Another one.', offerType: 'BASE_GAME',
        price: { totalPrice: { discountPrice: 0, originalPrice: 999 } },
        catalogNs: { mappings: [{ pageSlug: 'second-lantern', pageType: 'productHome' }] },
        keyImages: [],
        promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: iso(-1), endDate: iso(6), discountSetting: { discountPercentage: 0 } }] }], upcomingPromotionalOffers: [] },
      }] : []), {
        // Holiday-sale mystery game: listed as upcoming, never claimed.
        title: 'Mystery Game 9 - Holiday Sale', id: 'mys9', namespace: 'nsm', description: 'Mystery Game 9 - Holiday Sale', offerType: 'BASE_GAME',
        price: { totalPrice: { discountPrice: 0, originalPrice: 0 } },
        catalogNs: { mappings: [{ pageSlug: 'mystery-game-9', pageType: 'productHome' }] },
        keyImages: [],
        promotions: { promotionalOffers: [], upcomingPromotionalOffers: [{ promotionalOffers: [{ startDate: iso(1), endDate: iso(2), discountSetting: { discountPercentage: 0 } }] }] },
      }] } } } } });
    }
    if (region && u.pathname === '/graphql' && /offerRegions/.test(req.postData() || '')) {
      const { variables } = JSON.parse(req.postData());
      const offers = Object.keys(variables).filter((k) => /^n\d+$/.test(k)).map((k) => k.slice(1));
      return route.fulfill({ json: { data: { Catalog: Object.fromEntries(offers.map((i) =>
        [`o${i}`, { countriesBlacklist: variables[`i${i}`] === 'off1' ? region.blocked : null, countriesWhitelist: null }])) } } });
    }
    if (region && u.pathname === '/id/api/location') {
      return region.country ? route.fulfill({ json: { country: region.country, city: 'Testville' } }) : route.fulfill({ status: 503, body: '' });
    }
    if (u.pathname === '/graphql') {
      const elements = /onSale|priceRange/.test(req.postData() || '') ? st.sales || [] : [];
      return route.fulfill({ json: { data: { Catalog: { searchStore: { elements, paging: { total: elements.length } } } } } });
    }
    // Signed out: the store's sign-in link leads to the accounts Epic remembers, and a click leads back.
    if (u.pathname === '/login') return route.fulfill(html("<script>location.replace('https://www.epicgames.com/id/login/switch-account?x=1')</script>"));
    if (u.pathname === '/id/login/switch-account') {
      st.signInPages = (st.signInPages || 0) + 1;
      return route.fulfill(html(`<h1>Welcome back</h1>${Array.from({ length: st.accounts }, (_, i) => `<div id="account-${i}" role="button"><b id="account-${i}-name">Testperson ${i}</b></div>`).join('')}<button>Use another account</button>
        <script>for (const c of document.querySelectorAll('[role="button"]')) c.onclick = () => fetch('/__fgc/picked').then(() => (location.href = 'https://store.epicgames.com/en-US/p/hollow-lantern'));</script>`));
    }
    if (u.pathname === '/__fgc/picked') {
      st.picked = (st.picked || 0) + 1;
      return route.fulfill({ status: 204, body: '' });
    }
    if (u.pathname === '/__fgc/passed') {
      st.cfPassed = !cfLoop;
      return route.fulfill({ status: 204, body: '' });
    }
    if (cloudflare && !st.cfPassed && u.pathname.startsWith('/en-US/p/hollow-lantern')) {
      return route.fulfill(html(`<title>Nur einen Moment…</title><div id="box">Bitte bestätigen</div>
        <script>window._cf_chl_opt = { cType: 'managed' };
          setTimeout(() => { document.title = ''; document.getElementById('box').remove(); }, 18000);
          setTimeout(() => fetch('/__fgc/passed').then(() => location.reload()), 21000);</script>`));
    }
    if (gateOnce && !st.gated && u.pathname.startsWith('/en-US/p/hollow-lantern')) {
      st.gated = true;
      return route.fulfill(html(`<egs-navigation isloggedin="true"></egs-navigation><section data-testid="content-gate"><p>${gateOnce}</p><button>Back to Store</button></section>`));
    }
    if (u.pathname === '/__fgc/age') {
      st.ageAnswers = (st.ageAnswers || 0) + 1;
      return route.fulfill({ status: 204, body: '' });
    }
    if (u.pathname === '/__fgc/gatedordered') {
      st.gatedOwned = true;
      return route.fulfill({ status: 204, body: '' });
    }
    if (ageFirst && u.pathname.startsWith('/en-US/p/gated-grove')) {
      const buy = (label) => `<aside><button id="buy">${label}</button></aside>`;
      return route.fulfill(html(`<egs-navigation isloggedin="true"></egs-navigation>${st.gatedOwned ? buy('In Library') : `
        <section data-testid="content-gate"><p>Enter your date of birth to continue</p><select><option>1990</option></select><button id="answer">Continue</button></section>
        <script>document.getElementById('answer').onclick = () => {
          fetch('/__fgc/age');
          document.querySelector('section').outerHTML = ${JSON.stringify(buy('Get'))};
          const b = document.getElementById('buy');
          b.onclick = () => { fetch('/__fgc/gatedordered'); b.textContent = 'In Library'; };
        };</script>`}`));
    }
    if (u.pathname === '/__fgc/paidclick') {
      st.paidClicks = (st.paidClicks || 0) + 1;
      return route.fulfill({ status: 204, body: '' });
    }
    if (slowPrice && isCheckout) {
      return route.fulfill(html(`<h2>Checkout</h2><div><span>Total</span><span id="t">$19.99</span></div><button id="po" onclick="fetch('/__fgc/paidclick')">Pay Now</button>
        <script>setTimeout(() => { document.getElementById('t').textContent = '$0.00'; const b = document.getElementById('po'); b.textContent = 'Add to Library';
          b.onclick = () => { fetch('/__fgc/ordered'); setTimeout(() => { document.body.innerHTML = '<h1>Thanks for your order!</h1>'; parent.postMessage('done', '*'); }, 700); }; }, 5000);</script>`));
    }
    if (gate && u.pathname.startsWith('/en-US/p/hollow-lantern')) {
      return route.fulfill(html(`<egs-navigation isloggedin="true"></egs-navigation><section data-testid="content-gate"><p>${gate}</p><button>OK</button></section>`));
    }
    if (u.pathname === '/__fgc/cookies') {
      st.cookies = true;
      return route.fulfill({ status: 204, body: '' });
    }
    if (u.pathname === '/__fgc/accepted') {
      st.accepted = (st.accepted || 0) + 1;
      return route.fulfill({ status: 204, body: '' });
    }
    if (u.pathname.startsWith('/en-US/p/hollow-lantern')) {
      st.pageLoads = (st.pageLoads || 0) + 1;
      const OWNED_OR_LOADING = st.owned ? local?.owned || 'In Library' : 'Loading';
      return route.fulfill(html(`<egs-navigation signinlinkhref="/login?state=x" isloggedin="${flip || (loggedOut && !st.picked) || (renews && st.pageLoads === 1) ? 'false' : 'true'}"></egs-navigation>
        ${flip ? `<script>setTimeout(() => document.querySelector('egs-navigation').setAttribute('isloggedin', 'true'), 2000);</script>` : ''}
        ${oldLayout
          ? `<div id="webPurchaseContainer"></div><aside><button id="buy" data-testid="purchase-cta-button">${OWNED_OR_LOADING}</button></aside>`
          : `<main><section class="_sidebar_i0oc6_7"><div><div><button id="buy" class="_sidebarBuyButton_i0oc6_33">${OWNED_OR_LOADING}</button></div></div></section></main>`}
        ${local?.cookies ? `<div id="onetrust-banner-sdk" role="dialog"><button onclick="fetch('/__fgc/cookies')">${local.cookies}</button></div>` : ''}
        <script>
          const b = document.getElementById('buy');
          const GET = ${JSON.stringify(ja ? '入手する' : local?.get || 'Get')};
          const DEVICE = ${JSON.stringify(local?.device || null)};
          setTimeout(() => { if (b.textContent === 'Loading') b.textContent = GET; }, 800);
          b.addEventListener('click', () => {
            if (b.textContent !== GET || document.getElementById('device')) return;
            if (!DEVICE) return openCheckout();
            const d = document.createElement('div'); d.id = 'device'; d.setAttribute('role', 'dialog');
            d.innerHTML = DEVICE.map((l) => '<button>' + l + '</button>').join('');
            d.lastChild.onclick = () => { d.remove(); fetch('/__fgc/accepted'); openCheckout(); };
            document.body.append(d);
          });
          function openCheckout() {
            const f = document.createElement('iframe');
            f.style.width = '600px'; f.style.height = '400px';
            if (${!!oldLayout}) {
              f.src = 'https://www.epicgames.com/store/purchase?offers=1-ns1-off1';
              return document.getElementById('webPurchaseContainer').append(f);
            }
            f.title = 'Checkout';
            f.src = 'https://store.epicgames.com/checkout?purchaseToken=abc123&locale=en-US#/free-checkout';
            const s = document.createElement('section'); s.setAttribute('role', 'dialog');
            s.append(f); document.body.append(s);
          }
          window.addEventListener('message', (e) => { if (e.data === 'done') b.textContent = ${JSON.stringify(local?.owned || 'In Library')}; });
        </script>`));
    }
    // The order reaches "Epic": the game is in the library from now on (unless the scenario says it never arrives).
    if (u.pathname === '/__fgc/ordered') {
      st.ordered = true;
      if (!neverOwned) st.owned = true;
      return route.fulfill({ status: 204, body: '' });
    }
    if (local?.ended && isCheckout) {
      const { text, hide, show, order, captcha, after } = local.ended;
      return route.fulfill(html(`<header><button>Testperson</button></header><p>${text}</p>
        <div id="end"><button>Continue browsing</button><button>TRY AGAIN</button></div>
        <script>
          const end = document.getElementById('end');
          for (const b of end.children) b.onclick = () => fetch('/__fgc/accepted');
          const at = (ms, f) => { if (ms !== null) setTimeout(f, ms); };
          at(${hide ?? null}, () => (end.hidden = true));
          at(${show ?? null}, () => (end.hidden = false));
          at(${captcha?.[0] ?? null}, () => { const f = document.createElement('iframe'); f.id = 'hc'; f.src = 'https://newassets.hcaptcha.com/captcha/v1/abc'; f.style.cssText = 'width:300px;height:300px'; document.body.append(f); });
          at(${captcha?.[1] ?? null}, () => document.getElementById('hc').remove());
          at(${order ?? null}, () => {
            end.hidden = true;
            const sum = document.createElement('div'); sum.innerHTML = '<span>Total</span><span>Free</span>';
            const po = document.createElement('button'); po.textContent = 'Add to Library';
            po.onclick = () => { fetch('/__fgc/ordered'); po.remove(); sum.remove(); end.hidden = false; setTimeout(() => parent.postMessage('done', '*'), ${after || 700}); };
            document.body.append(sum, po);
          });
        </script>`));
    }
    if (local?.page && isCheckout) {
      return route.fulfill(html(`<div id="purchase-app-root"><h1>Checkout</h1><div><span>A</span><span>EUR4CK94X</span></div>
        <div><span>${title}</span><span>${local.page}</span></div><p>This is free. Add it to your library to get started.</p>
        <p>You may also like: Bloons TD 6, WRC 10</p><button id="po">${local.add}</button>
        <p><span>Session ID</span><span>: a725ffbdce03ad6d</span></p><p><span>IP Address</span><span>: 10.20.30.40</span></p></div>
        <script>document.getElementById('po').onclick = () => { fetch('/__fgc/ordered'); setTimeout(() => {
          document.body.innerHTML = '<h1>Thanks for your order!</h1>'; parent.postMessage('done', '*'); }, 700); };</script>`));
    }
    if (local && isCheckout) {
      const ask = local.ask ? `<div role="dialog" id="ask" ${paid ? '' : 'hidden'}>${local.ask.map((l) => `<button>${l}</button>`).join('')}</div>` : '';
      return route.fulfill(html(`<header><button>Testperson</button></header><button>Testperson Zwei</button><button>Visa 4242</button>
        ${(local.rows || []).map(([name, amount]) => `<div><span>${name}</span><span>${amount}</span></div>`).join('')}
        <div class="order-summary" id="sum"><span>${local.total}</span><span>${paid ? local.price : local.free}</span></div><button id="po" class="payment-order-confirm__btn">${local.add}</button>${ask}
        <script>
          const late = ${local.late || 0};
          if (late) { const sum = document.getElementById('sum'); const was = sum.innerHTML; sum.textContent = ''; setTimeout(() => (sum.innerHTML = was), late); }
          const ask = document.getElementById('ask');
          const order = () => { fetch('/__fgc/ordered'); setTimeout(() => { document.body.innerHTML = '<h1>${local.thanks || 'OK'}</h1>'; ${local.thanks ? '' : "parent.postMessage('done', '*');"} }, 700); };
          document.getElementById('po').onclick = () => {
            if (!ask) return order();
            if (!ask.hidden) return;
            ask.hidden = false;
            if (${local.closes || 0}) setTimeout(() => { ask.remove(); order(); }, ${local.closes || 0});
          };
          if (ask) ask.lastChild.onclick = () => { fetch('/__fgc/accepted'); ask.remove(); order(); };
        </script>`));
    }
    if (isCheckout) {
      const body = ja
        // Japanese account. Paid: the order button still says "add to library", so only the total can tell.
        ? `<h2>購入手続き</h2><div class="order-summary"><span>合計</span><span>${paid ? '¥2,050' : '無料'}</span></div><button id="po">ライブラリに追加</button>`
        : limit && !st.limitOver
        ? `<h2>Checkout</h2><p>You are currently unable to download any more free games at this time. Please try again later.</p>`
        : base
        ? `<h2>Checkout</h2><div class="payment-alert--ERROR">You must own the base game to purchase this add-on.</div><button id="po" disabled>Place Order</button>`
        : paid
        ? `<h2>Checkout</h2><div class="order-summary"><span>Total</span><span>$19.99</span></div><button id="po">Place Order</button>`
        : `<h2>Checkout</h2><div class="order-summary"><span>Total</span><span>Free</span></div><button id="po">Add to Library</button>`;
      const captcha = frameCaptcha
        ? `<iframe id="hc" src="https://newassets.hcaptcha.com/captcha/v1/abc" style="width:300px;height:300px"></iframe>
           <script>document.getElementById('po').disabled = true;
             setTimeout(() => { document.getElementById('hc').remove(); document.getElementById('po').disabled = false; }, ${frameCaptcha});</script>`
        : '';
      return route.fulfill(html(`${body}${captcha}
        <script>document.getElementById('po').onclick = () => { window.__clicked = true; fetch('/__fgc/ordered'); setTimeout(() => {
          document.body.innerHTML = '${limitLate ? '<p>You are currently unable to download any more free games at this time.</p>' : '<h1>Thanks for your order!</h1>'}'; ${limitLate ? '' : "parent.postMessage('done', '*');"} }, 700); };</script>`));
    }
    return route.fulfill({ status: 404, body: '' });
  });
}

if (scenario === '--list') {
  console.log(Object.keys(scenarios).join('\n'));
  process.exit(0);
}

// What the browser's pages do, written down as it happens (tests/run.cjs shows it when the try fails).
// When a page's process crashes, Playwright may throw "Target crashed" from its own message handler,
// which says neither which page it was nor when; or nothing at all, and the scenario waits for minutes.
const started = Date.now();
const note = (what) => console.log(`${((Date.now() - started) / 1000).toFixed(1)} s  page ${what}`);
let stopped = false;
function fail(e) {
  if (stopped) return;
  stopped = true;
  console.error(e);
  setTimeout(() => process.exit(1), 300); // the line that names the crashed page can come just after the error
}
function watchPages(ctx) {
  const watch = (p) => {
    const url = () => p.url().slice(0, 100);
    note(`opened ${url()}`);
    p.on('framenavigated', (f) => { if (f === p.mainFrame()) note(`at ${url()}`); });
    p.on('close', () => note(`closed ${url()}`));
    p.on('crash', () => { note(`CRASHED ${url()}`); fail(new Error('Target crashed')); });
  };
  ctx.pages().forEach(watch);
  ctx.on('page', watch);
}
process.on('uncaughtException', fail); // a rejection nobody handles ends up here too

/**
 * Claim tabs are created blank and sent to the store at once. With Playwright attached, about one in
 * a hundred then stays blank; when the extension sends it again after 8 seconds, Playwright calls the
 * page crashed and the scenario is lost (#141). Without Playwright that didn't happen in 1,241 tabs.
 * So here the extension gets its new tab once the blank page is there. What it does when a tab does
 * stay blank is tested by the scenario "blanktab".
 */
const settleBlankTabs = (sw) => sw.evaluate(() => {
  const settled = async (tabId) => {
    for (let i = 0; i < 80; i++) {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      if (!t || t.status === 'complete') return;
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const { create } = chrome.tabs;
  chrome.tabs.create = async (o) => {
    const tab = await create.call(chrome.tabs, o);
    if (o.url === 'about:blank') await settled(tab.id);
    return tab;
  };
  const createWindow = chrome.windows.create;
  chrome.windows.create = async (o) => {
    const win = await createWindow.call(chrome.windows, o);
    if (o.url === 'about:blank' && win?.tabs?.[0]) await settled(win.tabs[0].id);
    return win;
  };
});

(async () => {
  const sc = scenarios[scenario];
  if (!sc) throw new Error(`unknown scenario "${scenario}" (see --list)`);
  const ext = testBuild(`ext-${scenario}`);
  const profile = path.join(WORK, `profile-${scenario}`);
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, launchOptions(ext));
  watchPages(ctx);
  const st = { hits: [] };
  await ctx.route(/\.(invalid)\/|^https:\/\/x\//, (r) => r.fulfill({ status: 404, body: '' }));
  await sc.routes(ctx, st);

  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const errors = [];
  sw.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (process.env.FGC_DEBUG) console.log('sw:', m.type(), m.text());
  });
  if (process.env.FGC_DEBUG) {
    ctx.on('requestfailed', (r) => console.log('requestfailed:', r.resourceType(), r.url().slice(0, 100), r.failure()?.errorText));
    ctx.on('response', (r) => { if (r.request().resourceType() === 'document') console.log('document:', r.status(), r.url().slice(0, 100)); });
    ctx.on('page', (p) => {
      p.on('framenavigated', (f) => { if (f === p.mainFrame()) console.log('navigated:', f.url().slice(0, 100)); });
      p.on('console', (m) => console.log('page:', p.url().slice(0, 60), m.type(), m.text()));
      p.on('pageerror', (e) => console.log('pageerror:', p.url().slice(0, 60), e.message));
    });
  }
  const id = new URL(sw.url()).host;
  // Wait for onInstalled to store the defaults.
  for (let i = 0; i < 50; i++) {
    const { settings } = await sw.evaluate(() => chrome.storage.local.get('settings'));
    if (settings) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await sw.evaluate(async ({ stores, extra, newDefaults }) => {
    const { settings } = await chrome.storage.local.get('settings');
    for (const k of Object.keys(settings.stores)) settings.stores[k] = stores.includes(k);
    // Scenarios were written for the 2.0.0 defaults; pin them unless a scenario tests today's.
    if (!newDefaults) Object.assign(settings, { autoClaim: true, steamIncludeDlc: false, steamSkipMature: false, steamSkipAi: false, gogUnsubscribe: false, fabAcceptEula: false, primeRedeemGog: true, indiegalaWheel: false });
    Object.assign(settings, extra, { welcomeDone: true });
    await chrome.storage.local.set({ settings });
    await chrome.alarms.clear('fgc-soon');
  }, { stores: sc.stores, extra: sc.settings || {}, newDefaults: !!sc.newDefaults });

  await settleBlankTabs(sw);
  if (sc.before) await sc.before(sw);

  // Tell tests/run.cjs the browser is up, so it can launch the next one.
  console.log('fgc:launched');
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`popup: ${e.message}`));
  await page.goto(`chrome-extension://${id}/popup/popup.html`);
  await page.click('#runBtn');
  if (sc.during) sc.during(ctx, st, sw);
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < (sc.maxWait || 120000)) {
    s = await sw.evaluate(() => chrome.storage.local.get(null));
    if (s.lastRun && !s.running) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const waitIdle = async () => {
    await new Promise((r) => setTimeout(r, 1500));
    const t1 = Date.now();
    while (Date.now() - t1 < 120000) {
      s = await sw.evaluate(() => chrome.storage.local.get(null));
      if (!s.running) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    s = await sw.evaluate(() => chrome.storage.local.get(null));
  };
  st.done = true;
  if (sc.after) await sc.after(page, sw, st, waitIdle);
  if (sc.probe) await sc.probe(ctx, st);
  let ok = false;
  try { ok = !!sc.expect(s, st); } catch (e) { console.log("expect threw:", e.message); }
  if (st.gap !== undefined) console.log('gap between Fab claims:', st.gap, 's');
  if (sc.after) console.log('after:', JSON.stringify({ reply: st.reply, firstStatus: st.firstStatus, buttonShown: st.buttonShown, buttonText: st.buttonText }));
  if (st.snapshot) console.log('lists when Steam started claiming:', JSON.stringify(st.snapshot));
  if (st.spread !== undefined) console.log('first contact spread across stores:', st.spread, 'ms');
  if (sc.probe) console.log('probe:', JSON.stringify({ boxTicked: st.boxTicked, title: st.title, clicks: st.clicks }));
  console.log(`[${scenario}] ${ok ? 'PASS' : 'FAIL'}`);
  console.log('claimed:', JSON.stringify(s.claimed));
  console.log('attempts:', JSON.stringify(s.attempts));
  console.log('storeStatus:', JSON.stringify(s.storeStatus));
  console.log('log:', s.log.map((l) => l.msg).join(' | '));
  if (st.banner) console.log('banner:', JSON.stringify({ ...st.banner, gone: st.bannerGone, notified: st.attnShown, titleAfter: st.titleAfter }));
  if (!ok) console.log('hits:', st.hits.join(', '));
  if (errors.length) console.log('errors:', errors.join(' | '));
  console.log('tabs left:', ctx.pages().map((p) => p.url()).filter((u) => !u.startsWith('chrome-extension')));
  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
  fs.rmSync(ext, { recursive: true, force: true });
  process.exit(stopped ? 1 : ok ? 0 : 2);
})().catch(fail);
