// Popup checks on the normal build (optional sites NOT granted): switching stores on
// asks for nothing; one "Allow all" asks once for every store; a pause counts down.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { ROOT, WORK, launchOptions } = require('./helpers.cjs');

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

(async () => {
  const ext = path.join(WORK, 'ext-popup');
  fs.rmSync(ext, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'dist', 'chrome'), ext, { recursive: true });
  const profile = path.join(WORK, 'profile-popup');
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, launchOptions(ext));
  await ctx.route(/^https?:/, (r) => r.fulfill({ status: 404, body: '' })); // no real site
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  for (let i = 0; i < 50; i++) {
    const { settings } = await sw.evaluate(() => chrome.storage.local.get('settings'));
    if (settings) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const fresh = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings.stores);
  check('A new install starts with Epic only', Object.keys(fresh).filter((k) => fresh[k]).join() === 'epic', JSON.stringify(fresh));
  await sw.evaluate(async () => {
    await chrome.alarms.clearAll();
    const { settings } = await chrome.storage.local.get('settings');
    for (const k of Object.keys(settings.stores)) settings.stores[k] = k === 'epic' || k === 'steam';
    settings.welcomeDone = true;
    await chrome.storage.local.set({ settings });
  });

  const page = await ctx.newPage();
  // Record permission requests instead of showing the browser's prompt.
  await page.addInitScript(() => {
    window.__requests = [];
    chrome.permissions.request = (p) => { window.__requests.push(p.origins); return Promise.resolve(false); };
  });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.goto(`chrome-extension://${id}/popup/popup.html`);
  await page.click('.tabs button[data-tab="settings"]');
  await page.locator('#settingsRoot .store-block').first().waitFor();

  for (const name of ['GOG', 'IndieGala', 'Fab']) {
    const row = page.locator('#settingsRoot .store-block > label.row', { hasText: name }).first();
    await row.locator('input.switch').check();
    await page.waitForTimeout(400);
  }
  const requested = await page.evaluate(() => window.__requests.length);
  check('Switching three stores on shows no prompt', requested === 0, `${requested} request(s)`);

  const fabLicence = () => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings.fabLicence);
  const licence = page.locator('.store-block', { hasText: 'Fab' }).getByLabel('Licence to take');
  check('Fab takes the Personal licence unless told otherwise', (await licence.inputValue()) === 'personal' && (await fabLicence()) === 'personal');
  await licence.selectOption({ label: 'Professional' });
  await page.waitForTimeout(500);
  check('The choice of licence is saved', (await fabLicence()) === 'professional' && (await licence.inputValue()) === 'professional');
  await licence.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(WORK, 'popup-fab.png') });

  const banner = page.locator('#banners .banner', { hasText: 'need access' });
  const text = (await banner.textContent().catch(() => '')) || '';
  check('One box lists all three stores', /GOG, IndieGala and Fab need access/.test(text), text.trim());
  await page.locator('main').evaluate((m) => { m.scrollTop = m.scrollHeight; });
  const seen = () => page.locator('#banners .access button').evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; });
  check('"Allow all" stays in sight at the end of Settings', await seen());
  check('Only one "Allow" box in the popup', (await page.locator('button', { hasText: /^Allow( all)?$/ }).count()) === 1);
  const heads = await page.locator('#settingsRoot h2').allTextContents();
  check('Settings order: Schedule, Notifications, Filters, Stores, Data', heads.join() === 'Schedule,Notifications,Filters,Stores,Data', heads.join());
  await page.locator('#minPrice').fill('4.99');
  await page.locator('#minPrice').blur();
  await page.getByLabel('Minimum rating').fill('70');
  await page.getByLabel('Skip games rated 18+').check();
  await page.waitForTimeout(500);
  const filters = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  check('The filters are saved', filters.minPrice === 4.99 && filters.minRating === 70 && filters.skipAdult === true && filters.steamMinPositive === 0);
  check('The rating slider says what it is set to', (await page.getByText('At least 70%').count()) === 1);
  await page.locator('#minPrice').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(WORK, 'popup-filters.png') });
  await page.getByRole('button', { name: 'Send a test' }).click();
  await page.waitForTimeout(500);
  const testNote = (await page.locator('#testNotifyNote').textContent()) || '';
  const shown = Object.keys(await sw.evaluate(() => chrome.notifications.getAll()));
  check('"Send a test" shows a notification', shown.includes('fgc-test') && /^Sent\./.test(testNote), `${shown.join()} | ${testNote.slice(0, 40)}`);

  await banner.locator('button', { hasText: 'Allow all' }).click();
  await page.waitForTimeout(300);
  const reqs = await page.evaluate(() => window.__requests);
  const hosts = (reqs[0] || []).join(' ');
  check('"Allow all" asks once', reqs.length === 1, `${reqs.length} request(s)`);
  check('…for every store’s sites', /gog\.com/.test(hosts) && /indiegala\.com/.test(hosts) && /fab\.com/.test(hosts), hosts);

  // Countdown: a pause stored by the background ticks down in the status bar.
  await sw.evaluate(() => chrome.storage.local.set({
    running: { startedAt: Date.now(), message: 'Waiting 30 s before the next Epic claim…', waitUntil: Date.now() + 30_000, waitStore: 'epic' },
  }));
  await page.waitForTimeout(1200);
  const a = await page.locator('#status').textContent();
  await page.waitForTimeout(2200);
  const b = await page.locator('#status').textContent();
  const n = (t) => Number((t.match(/Waiting (\d+) s/) || [])[1]);
  check('The pause counts down', n(a) > n(b) && n(b) > 0 && /before the next Epic claim/.test(b), `${a.trim()} → ${b.trim()}`);

  const steamRow = await page.locator('#settingsRoot .store-block > label.row', { hasText: 'Steam' }).first().textContent();
  check('Settings warn about Steam and automation', /bans automated tools/.test(steamRow) && /own risk/.test(steamRow), steamRow.trim().slice(0, 60));

  // Switching Steam on needs a yes to its warning; switching it off doesn't.
  const steamSwitch = page.locator('#settingsRoot .store-block > label.row', { hasText: 'Steam' }).first().locator('input.switch');
  const steamOn = () => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings.stores.steam);
  const risk = page.locator('dialog.risk');
  await steamSwitch.click();
  await page.waitForTimeout(400);
  check('Steam switches off without a question, also during a check', (await steamOn()) === false && (await risk.count()) === 0);
  await steamSwitch.click();
  await risk.waitFor();
  const focused = await page.evaluate(() => document.activeElement?.textContent);
  check('Switching Steam on warns first', /restrict or close your account/.test(await risk.textContent()) && (await steamOn()) === false && focused === 'Cancel', `focus: ${focused}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('Esc leaves Steam off', (await steamOn()) === false && (await risk.count()) === 0 && !(await steamSwitch.isChecked()));
  await steamSwitch.click();
  await risk.getByText('Cancel').click();
  await page.waitForTimeout(400);
  check('Cancel leaves Steam off', (await steamOn()) === false && !(await steamSwitch.isChecked()));
  await steamSwitch.click();
  await risk.waitFor();
  if (process.env.FGC_SHOTS) await page.screenshot({ path: path.join(process.env.FGC_SHOTS, 'risk.png') });
  await risk.locator('.risk-allow').click();
  await page.waitForTimeout(400);
  check('"Allow anyway" switches Steam on', (await steamOn()) === true && (await steamSwitch.isChecked()));

  // Once a week: the next check is on the picked day and hour, also after the browser restarts.
  await page.locator('#interval').selectOption('weekly');
  await page.waitForTimeout(400);
  const menus = page.locator('#settingsRoot .group-box').first().locator('select');
  await menus.nth(1).selectOption('2');
  await page.waitForTimeout(300);
  await menus.nth(2).selectOption('7');
  await page.waitForTimeout(400);
  const alarm = () => sw.evaluate(async () => {
    const a = await chrome.alarms.get('fgc-check');
    const d = new Date(a.scheduledTime);
    return { day: d.getDay(), hour: d.getHours(), minute: d.getMinutes(), period: a.periodInMinutes, days: (d.getTime() - Date.now()) / 86_400_000 };
  });
  const w = await alarm();
  check('The weekly check is on Tuesday at 7', w.day === 2 && w.hour === 7 && w.minute === 0 && w.period === 10080 && w.days > 0 && w.days <= 7, JSON.stringify(w));
  await page.locator('#interval').selectOption('6h');
  await page.waitForTimeout(400);
  check('Back to every 6 hours', (await alarm()).period === 360);

  // With every switched-on store allowed, Settings shows no stray text (rc.15 showed "null").
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    for (const k of Object.keys(settings.stores)) settings.stores[k] = k === 'epic' || k === 'steam';
    await chrome.storage.local.set({ settings });
  });
  await page.waitForTimeout(700);
  await page.click('.tabs button[data-tab="settings"]');
  const settingsText = await page.locator('#settingsRoot').evaluate((r) => [...r.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''));
  check('Settings shows no stray "null"', !/null/.test(settingsText), JSON.stringify(settingsText));

  // "Done": claimed and already-owned games leave "Free now" for a collapsed Done section.
  const game = (id, extra = {}) => ({
    key: `epic:${id}`, store: 'epic', id, title: id.replace(/-/g, ' '), url: `https://store.epicgames.com/en-US/p/${id}`,
    image: '', status: 'available', ...extra,
  });
  const runStart = Date.now() - 60_000;
  await sw.evaluate(({ games, claimed, running }) => chrome.storage.local.set({ games, claimed, running, lastRun: { at: Date.now(), trigger: 'manual', claimed: 1 } }), {
    games: { epic: [game('still-free'), game('claimed-earlier'), game('owned-before', { status: 'owned' }), game('claimed-just-now')] },
    claimed: {
      'epic:claimed-earlier': { key: 'epic:claimed-earlier', store: 'epic', title: 'claimed earlier', how: 'claimed', at: runStart - 86_400_000 },
      'epic:claimed-just-now': { key: 'epic:claimed-just-now', store: 'epic', title: 'claimed just now', how: 'claimed', at: runStart + 30_000 },
    },
    running: { startedAt: runStart, message: 'Checking Epic Games Store…' },
  });
  await page.click('.tabs button[data-tab="games"]');
  await page.waitForTimeout(700);
  const sections = async () => page.locator('#gameSections .group').evaluateAll((gs) => gs.map((g) => ({
    title: (g.querySelector('h3, summary')?.textContent || '').trim(),
    items: [...g.querySelectorAll('.game .title')].map((t) => t.textContent),
  })));
  let sec = await sections();
  const free = sec.find((x) => x.title.startsWith('Free now'));
  const done = sec.find((x) => x.title.startsWith('Done'));
  check('During a check, a game claimed in it stays in Free now', free?.items.includes('claimed just now'), JSON.stringify(sec));
  check('Earlier claims and owned games are under Done', done?.title === 'Done (2)' && done.items.includes('claimed earlier') && done.items.includes('owned before'), JSON.stringify(done));
  check('Done is collapsed', (await page.locator('#gameSections details.group').count()) === 1 && !(await page.locator('#gameSections details.group').getAttribute('open')));

  // The keyboard: every game can be opened, and a redraw (a check makes many) keeps the place.
  const here = () => page.evaluate(() => { const a = document.activeElement; return a.getAttribute('aria-label') || a.textContent; });
  const redrawn = async (extra = {}) => { await sw.evaluate((x) => chrome.storage.local.set({ lastRun: { at: Date.now(), trigger: 'manual', claimed: 0 }, ...x }), extra); await page.waitForTimeout(500); };
  await redrawn({ running: null, games: { epic: [game('first'), game('second'), game('claimed-earlier')] } });
  const link = page.locator('a.title', { hasText: 'second' });
  check('A game is a link the keyboard reaches', (await link.getAttribute('href') || '').startsWith('https://'));
  await page.getByRole('button', { name: 'Claim now: second' }).focus();
  await page.locator('#gameSections details.group summary').evaluate((n) => { n.parentElement.open = true; });
  await redrawn();
  check('A redraw keeps the keyboard\'s place', (await here()) === 'Claim now: second', await here());
  check('A redraw keeps an open group open', await page.locator('#gameSections details.group').evaluate((d) => d.open));
  await page.getByRole('button', { name: 'Ignore: first' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  check('After a game leaves the list, the next one has the focus', /second/.test(await here()), await here());
  await sw.evaluate(() => chrome.storage.local.set({ ignored: {} }));
  await page.locator('.tabs button[data-tab="games"]').focus();
  await page.keyboard.press('ArrowLeft');
  check('The arrow keys go through the tabs, around the end', (await here()) === 'Settings' && await page.locator('#tab-settings').isVisible());
  await page.keyboard.press('ArrowRight');
  check('And back', (await here()) === 'Free Games' && await page.locator('#tab-games').isVisible());

  // A store's options are folded, but show when it's switched on: some of them act for the user.
  await page.click('.tabs button[data-tab="settings"]');
  const fab = page.locator('#settingsRoot .store-block[data-key="fab"]');
  await fab.locator('> label.row input.switch').uncheck();
  await page.waitForTimeout(400);
  await fab.locator('> label.row input.switch').check();
  await page.waitForTimeout(600);
  check('Switching a store on shows its options', await fab.locator('.sub-options').isVisible() && !(await page.locator('.store-block[data-key="epic"] .sub-options').isVisible()));
  check('The switch keeps the focus', await fab.locator('> label.row input.switch').evaluate((n) => n === document.activeElement));
  await fab.locator('> label.row input.switch').uncheck();
  await page.waitForTimeout(400);
  await page.click('.tabs button[data-tab="games"]');

  // Not sold here: says so, and can still be tried by hand.
  await sw.evaluate((g) => chrome.storage.local.set({ games: { epic: [g] }, running: null }), game('locked-game', { regionLocked: true, note: 'Not sold in your region' }));
  await page.waitForTimeout(700);
  const locked = await page.locator('#gameSections .game', { hasText: 'locked game' }).textContent();
  check('A region-locked game says so and offers "Try anyway"', /Not available/.test(locked) && /Not sold in your region/.test(locked) && /Try anyway/.test(locked), locked);

  await sw.evaluate((games) => chrome.storage.local.set({ games, running: null }), { epic: [game('still-free'), game('claimed-earlier'), game('owned-before', { status: 'owned' }), game('claimed-just-now')] });
  await page.waitForTimeout(700);
  sec = await sections();
  check('After the check, it moves to Done', sec.find((x) => x.title.startsWith('Free now'))?.items.join() === 'still free' && sec.find((x) => x.title.startsWith('Done'))?.title === 'Done (3)', JSON.stringify(sec));
  const chip = (await page.locator('#chips button', { hasText: 'Epic' }).textContent()).trim();
  check('The store chip counts only games still to do', /Epic\s*1$/.test(chip), chip);
  await page.locator('#gameSections details.group summary').click();
  await page.setViewportSize({ width: 400, height: 600 });
  await page.screenshot({ path: path.join(WORK, 'popup-done.png') });

  await sw.evaluate(() => chrome.storage.local.set({ claimed: {
    'epic:still-free': { key: 'epic:still-free', store: 'epic', title: 'still free', how: 'claimed', at: Date.now() - 5000 },
    'epic:claimed-earlier': { key: 'epic:claimed-earlier', store: 'epic', title: 'claimed earlier', how: 'claimed', at: Date.now() - 86_400_000 },
    'epic:claimed-just-now': { key: 'epic:claimed-just-now', store: 'epic', title: 'claimed just now', how: 'claimed', at: Date.now() - 9000 },
  } }));
  await page.waitForTimeout(700);
  const caught = (await page.locator('.caught-up').textContent().catch(() => '')) || '';
  check('All done: an "All caught up" line', /All caught up: all 4 free games/.test(caught), caught);

  // What the claims were worth, and why a store that's switched on shows nothing.
  await sw.evaluate(async () => {
    const { claimed } = await chrome.storage.local.get('claimed');
    claimed['epic:still-free'].worth = 29.99;
    claimed['epic:claimed-just-now'].worth = 9.99;
    await chrome.storage.local.set({ claimed, storeStatus: { epic: { status: 'ok', at: Date.now() }, steam: { status: 'ok', at: Date.now() } } });
  });
  await page.waitForTimeout(700);
  const quiet = () => page.locator('#gameSections .quiet').allTextContents();
  check('A store with nothing free says so', (await quiet()).join() === 'Nothing free right now: Steam', (await quiet()).join());
  if (process.env.FGC_SHOTS) await page.screenshot({ path: path.join(process.env.FGC_SHOTS, 'quiet.png') });
  await sw.evaluate(() => chrome.storage.local.set({ storeStatus: { steam: { status: 'refused', at: Date.now() } }, steamWaitUntil: Date.now() + 36e5 }));
  await page.waitForTimeout(700);
  check('Steam refusing checks shows one quiet line', /^Steam is turning down checks for now\. Next try: /.test((await quiet()).join()), (await quiet()).join());
  await page.click('.tabs button[data-tab="history"]');
  const worthLine = (await page.locator('#historyWorth').textContent()) || '';
  check('The Claimed tab adds up the prices it knows', worthLine === 'Worth about $40 (2 of 3 games have a known price)', worthLine);
  if (process.env.FGC_SHOTS) await page.screenshot({ path: path.join(process.env.FGC_SHOTS, 'worth.png') });
  await sw.evaluate(async () => { await chrome.storage.local.set({ storeStatus: {} }); await chrome.storage.local.remove('steamWaitUntil'); });
  await page.click('.tabs button[data-tab="games"]');

  // "Claim free games automatically?" after a check leaves games waiting (default install).
  await sw.evaluate((g) => chrome.storage.local.set({
    games: { epic: [g, { ...g, key: 'epic:two', title: 'two' }], steam: [{ ...g, key: 'steam:three', store: 'steam', title: 'three' }] },
    claimed: {}, ignored: { 'steam:three': true }, running: null,
    autoClaimAsk: { pending: { at: Date.now(), count: 3 } },
  }), game('one'));
  await page.click('.tabs button[data-tab="games"]');
  await page.waitForTimeout(700);
  const card = page.getByRole('region', { name: 'Claim free games automatically?' });
  const cardText = (await card.textContent().catch(() => '')) || '';
  check('Ask card shows after a check, counting games still to claim', /2 free games are waiting/.test(cardText), cardText.slice(0, 60));
  const minPrice = (n, worth) => sw.evaluate(async ([n, worth]) => {
    const { settings, games } = await chrome.storage.local.get(['settings', 'games']);
    games.epic[1].worth = worth;
    await chrome.storage.local.set({ settings: { ...settings, minPrice: n }, games });
  }, [n, worth]);
  await minPrice(5, 1.99);
  await page.waitForTimeout(700);
  const cardFiltered = (await card.textContent().catch(() => '')) || '';
  check("Ask card doesn't count a game the filters skip", /1 free game is waiting/.test(cardFiltered), cardFiltered.slice(0, 60));
  await minPrice(0, undefined);
  await page.waitForTimeout(700);
  check('Ask card offers on, not now, and never', (await card.getByRole('button').allTextContents()).join('|') === "Turn on and claim now|Not now|Don't ask again");
  await page.setViewportSize({ width: 400, height: 600 });
  await page.screenshot({ path: path.join(WORK, 'popup-ask.png') });
  await sw.evaluate(() => chrome.storage.local.set({ running: { text: 'Checking stores…', startedAt: Date.now() } }));
  await page.waitForTimeout(700);
  check('Ask card hides during a check', (await card.count()) === 0);
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ running: null, settings: { ...settings, autoClaim: true } });
  });
  await page.waitForTimeout(700);
  check('Ask card hides once claiming automatically is on', (await card.count()) === 0);

  // "What's new" after an update: one line, dismissible.
  await sw.evaluate(() => chrome.storage.local.set({ whatsNew: { version: '9.9.9', at: Date.now() } }));
  await page.waitForTimeout(700);
  const wn = page.locator('#banners .banner', { hasText: 'Updated to 9.9.9.' });
  check('"What\'s new" shows after an update', (await wn.count()) === 1);
  await wn.getByRole('button', { name: 'Dismiss' }).click();
  await page.waitForTimeout(700);
  check('"What\'s new" goes away when dismissed', (await wn.count()) === 0 && !(await sw.evaluate(() => chrome.storage.local.get('whatsNew'))).whatsNew);

  // A copy loaded by hand says so, in Settings and in the diagnostics; one from a store doesn't.
  const { version_name: built } = await sw.evaluate(() => chrome.runtime.getManifest());
  for (const [what, getSelf, line, hint] of [
    ['loaded by hand', null, 'Installed: loaded by hand', true],
    ['from a store', "() => Promise.resolve({ installType: 'normal' })", 'Installed: normally, as from a store', false],
    ["whose browser won't say", "() => Promise.reject(new Error('no'))", 'Installed: unknown', false],
  ]) {
    const p = await ctx.newPage();
    await p.addInitScript(`navigator.clipboard.writeText = async (text) => { window.__copied = text; }; ${getSelf ? `chrome.management.getSelf = ${getSelf};` : ''}`);
    await p.goto(`chrome-extension://${id}/popup/popup.html`);
    await p.click('.tabs button[data-tab="settings"]');
    const about = await p.locator('#settingsRoot p.fine', { hasText: `Version ${built}` }).innerText();
    await p.click('.tabs button[data-tab="history"]');
    await p.evaluate(() => document.getElementById('copyDiagBtn').click()); // it's in the folded activity log
    await p.waitForFunction(() => window.__copied);
    const copied = (await p.evaluate(() => window.__copied)).split('\n');
    check(`A copy ${what}: Settings`, about.includes('loaded by hand') === hint, about);
    // The alert for repeated problem reports reads the version from the first line, which must hold nothing else.
    check(`A copy ${what}: diagnostics`, copied[0] === `Loot Magpie ${built}` && copied[1] === line, copied.slice(0, 2).join(' | '));
    await p.close();
  }

  // Logged out: only Epic's banner says how to stay signed in.
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({
      settings: { ...settings, stores: { ...settings.stores, epic: true, steam: true } },
      storeStatus: { epic: { status: 'notLoggedIn', at: Date.now() }, steam: { status: 'notLoggedIn', at: Date.now() } },
    });
  });
  await page.waitForTimeout(700);
  const loginBanner = async (name) => (await page.locator('#banners .banner', { hasText: `not logged in to ${name}` }).textContent().catch(() => '')) || '';
  const [epicLogin, steamLogin] = [await loginBanner('Epic'), await loginBanner('Steam')];
  check('Epic\'s login banner says to tick "Remember me"', /Tick “Remember me”/.test(epicLogin), epicLogin);
  check("…and another store's doesn't", /Log in/.test(steamLogin) && !/Remember me/.test(steamLogin), steamLogin);
  if (process.env.FGC_SHOTS) await page.screenshot({ path: path.join(process.env.FGC_SHOTS, 'login.png') });
  // A check redraws the notices often: the keyboard's place and the answer to a click must survive that.
  await redrawn({ running: { startedAt: Date.now(), message: 'Checking…' } });
  const steamNotice = page.locator('#banners .banner', { hasText: 'not logged in to Steam' });
  await steamNotice.getByRole('button', { name: 'Log in', exact: true }).focus();
  await redrawn();
  const place = await page.evaluate(() => `${document.activeElement.textContent} | ${document.activeElement.closest('.banner')?.textContent || ''}`);
  check("A redraw keeps the keyboard's place in the notices, at the right store", /^Log in \| .*to Steam/.test(place), place.trim().slice(0, 60));
  await page.evaluate(() => {
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (m) => (m.type === 'fgc:loggedIn' ? Promise.resolve({ ok: true, queued: true }) : real(m));
  });
  const goOn = (notice) => notice.locator('button').nth(1);
  await goOn(steamNotice).click();
  await page.evaluate(() => chrome.storage.local.set({ log: [] })); // the check goes on
  await page.waitForTimeout(500);
  check('"Queued" stays while the check runs', /^Queued/.test(await goOn(steamNotice).textContent()) && (await goOn(steamNotice).isDisabled()), await goOn(steamNotice).textContent());
  check("…and only for that store", await goOn(page.locator('#banners .banner', { hasText: 'not logged in to Epic' })).isEnabled());
  await redrawn({ running: null });
  check('After the check it can be clicked again', /continue/.test(await goOn(steamNotice).textContent()) && (await goOn(steamNotice).isEnabled()), await goOn(steamNotice).textContent());
  await sw.evaluate(() => chrome.storage.local.set({ running: { startedAt: Date.now(), message: 'Checking…' } }));
  await page.waitForTimeout(500);
  await goOn(steamNotice).click();
  await page.waitForTimeout(2100);
  const stayedOff = await goOn(steamNotice).isDisabled();
  await sw.evaluate(() => chrome.storage.local.set({ running: null }));
  await page.waitForTimeout(500);
  check('…also when the check broke off', stayedOff && (await goOn(steamNotice).isEnabled()));
  await sw.evaluate(() => chrome.storage.local.set({ storeStatus: {} }));
  await page.waitForTimeout(700);

  // "Only list, don't claim" for one store.
  {
    const before = await sw.evaluate(() => chrome.storage.local.get(null));
    const game = (store) => ({ key: `${store}:lo`, store, id: 'lo', title: `List ${store}`, url: 'https://store.epicgames.com/en-US/', image: '', status: 'available', firstSeen: Date.now() });
    const setup = (settings, extra = {}) => sw.evaluate(async ({ settings: c, extra: e }) => {
      const { settings: s } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...s, ...c, stores: { ...s.stores, epic: true, steam: true, gog: false, indiegala: false, fab: false, other: false } }, ...e });
    }, { settings, extra }).then(() => page.waitForTimeout(700));
    const none = { minPrice: 0, minRating: 0, skipAdult: false };
    await setup({ ...none, autoClaim: false }, { games: { epic: [game('epic')], steam: [game('steam')] }, claimed: {}, attempts: {}, ignored: {}, storeStatus: {}, running: null, autoClaimAsk: {} });
    await page.click('.tabs button[data-tab="settings"]');
    const only = page.locator('.store-block', { hasText: 'Steam' }).getByLabel("Only list, don't claim");
    check('"Only list" is hidden while nothing is claimed automatically', (await page.getByLabel("Only list, don't claim").count()) === 0);
    await setup({ autoClaim: true });
    check('"Only list" shows for each store that claims, switched off', (await page.getByLabel("Only list, don't claim").count()) === 2 && !(await only.isChecked()));
    await only.check();
    await page.waitForTimeout(700);
    const saved = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings.listOnly);
    check('"Only list" is saved for that store alone', Object.keys(saved).filter((k) => saved[k]).join() === 'steam' && (await only.isChecked()), JSON.stringify(saved));
    await page.click('.tabs button[data-tab="games"]');
    const cardOf = (store) => page.locator('#tab-games li, #tab-games .game', { hasText: `List ${store}` }).first().innerText();
    const [steamCard, epicCard] = [await cardOf('steam'), await cardOf('epic')];
    check('Its games say "Not claimed" and keep "Claim now"; other stores\' still wait', /Not claimed/.test(steamCard) && /Claim now/.test(steamCard) && /Waiting/.test(epicCard), `${steamCard} | ${epicCard}`);
    const title = () => page.locator('#runBtn').getAttribute('title');
    const mixed = await title();
    await setup({ listOnly: { epic: true, steam: true } });
    check('"Check now" says when every store only lists', /claim what's free/.test(mixed) && /only listed/.test(await title()), `${mixed} | ${await title()}`);
    await setup({ autoClaim: false, listOnly: { steam: true } }, { autoClaimAsk: { pending: { at: Date.now(), count: 1 } } });
    const asked = await page.locator('#banners section.ask').innerText().catch(() => '');
    check('The question to claim automatically leaves that store out of its count', /free game is waiting/i.test(asked) && !/2 free/.test(asked), asked.slice(0, 80));
    await sw.evaluate(async (s) => { await chrome.storage.local.clear(); await chrome.storage.local.set(s); }, before);
    await page.waitForTimeout(700);
  }

  // "Report a problem": opens the empty GitHub form; nothing about the user in the link.
  await page.click('.tabs button[data-tab="history"]');
  await page.locator('details.log summary').click();
  await page.evaluate(() => {
    window.__opened = [];
    chrome.tabs.create = (o) => { window.__opened.push(o.url); return Promise.resolve({}); }; // no real site in tests
  });
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await page.waitForTimeout(300);
  const reportUrl = (await page.evaluate(() => window.__opened)).join(' ');
  check('"Report a problem" opens the GitHub form with nothing added', reportUrl === 'https://github.com/BL4CKZ375U/loot-magpie/issues/new?template=problem-report.yml', reportUrl);

  // "Rate us" card. First the decision alone, at its limits.
  const DAY = 86_400_000;
  const { rateCardDue } = await import(pathToFileURL(path.join(ext, 'popup', 'rate.js')).href);
  const now = Date.now();
  const history = (n, age, how = 'claimed') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`epic:${how}-${i}`, {
    key: `epic:${how}-${i}`, store: 'epic', title: `${how} ${i}`, how, at: i ? now : now - age, // only the first is old
  }]));
  const due = (o = {}) => rateCardDue({ url: 'https://example.com/', claimed: history(5, 7 * DAY), ask: {}, clear: true, now, ...o });
  check('Rate: due at exactly 5 claims and 7 days', due() === true);
  check('Rate: not due with 4 claims', !due({ claimed: history(4, 30 * DAY) }));
  check('Rate: games already owned do not count', !due({ claimed: { ...history(4, 30 * DAY), ...history(9, 30 * DAY, 'owned') } }));
  check('Rate: an old owned game does not start the 7 days', !due({ claimed: { ...history(5, DAY), ...history(1, 30 * DAY, 'owned') } }));
  check('Rate: not due 1 ms before 7 days', !due({ claimed: history(5, 7 * DAY - 1) }));
  check('Rate: not due without a link, or when something else shows', !due({ url: '' }) && !due({ clear: false }));
  check('Rate: "Not now" ends exactly on time; "never" stays', !due({ ask: { snoozedUntil: now + 1 } }) && due({ ask: { snoozedUntil: now } }) && !due({ ask: { never: true } }));

  // Then the popup itself. Each case starts from a state where the card is due.
  const rate = page.getByRole('region', { name: 'Rate Loot Magpie?' });
  const rateState = async (extra = {}) => {
    await sw.evaluate(async (s) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.remove(['whatsNew', 'rateAsk', 'tour']);
      await chrome.storage.local.set({ settings: { ...settings, autoClaim: true, welcomeDone: true }, ...s });
    }, { claimed: history(5, 8 * DAY), games: { epic: [game('rate-me')] }, attempts: {}, ignored: {}, storeStatus: {}, autoClaimAsk: {}, running: null, ...extra });
    await page.reload();
    await page.locator('#settingsRoot h2').first().waitFor({ state: 'attached' });
    await page.evaluate(() => {
      window.__opened = [];
      chrome.tabs.create = (o) => { window.__opened.push(o.url); return Promise.resolve({}); }; // no real site in tests
    });
  };
  const rateAsk = async () => (await sw.evaluate(() => chrome.storage.local.get('rateAsk'))).rateAsk;

  // The same state is tried without a link (as in a browser whose store has no listing yet) and with one:
  // the link is put into this test's own copy of the extension.
  const constants = path.join(ext, 'shared', 'constants.js');
  const shipped = fs.readFileSync(constants, 'utf8');
  const withLink = (url) => {
    const out = shipped.replace(/(REVIEW_URLS = \{\s*chrome: )'[^']*'/, `$1'${url}'`);
    if (!out.includes(`chrome: '${url}'`)) throw new Error('REVIEW_URLS not found in constants.js');
    fs.writeFileSync(constants, out);
  };
  const REVIEWS = 'https://chromewebstore.google.com/detail/test/reviews';
  check('The shipped review link is this extension\'s own', /chrome: 'https:\/\/chromewebstore\.google\.com\/detail\/loot-magpie\/njelcdflchkcmcnmfboanfplhhlklcik\/reviews'/.test(shipped));
  withLink('');
  await rateState();
  check('Rate card never shows while the link is empty', (await rate.count()) === 0);
  withLink(REVIEWS);
  await rateState();
  check('Rate card shows when due', (await rate.count()) === 1 && (await page.locator('#banners > *').count()) === 1);
  check('Rate card offers rate, not now, and never', (await rate.getByRole('button').allTextContents()).join('|') === "Rate it|Not now|Don't ask again");
  await page.screenshot({ path: path.join(WORK, 'popup-rate.png') });

  // Another card, a problem or too few claims: no rate card. `shows` proves the other one is there.
  const { settings: base } = await sw.evaluate(() => chrome.storage.local.get('settings'));
  const failed1 = { 'epic:rate-me': { count: 1, at: now, status: 'error', message: 'x' } };
  for (const [name, extra, shows] of [
    ['with 4 claims', { claimed: history(4, 8 * DAY) }],
    ['under 7 days', { claimed: history(5, 6 * DAY) }],
    ['during a check', { running: { startedAt: now, message: 'Checking stores…' } }],
    ['while a failed claim waits', { attempts: failed1 }],
    ['when a store had errors', { storeStatus: { epic: { status: 'error', at: now } } }],
    ['with a login banner', { storeStatus: { epic: { status: 'notLoggedIn', at: now } } }, /not logged in to Epic/],
    ["with the What's new line", { whatsNew: { version: '9.9.9', at: now } }, /Updated to 9\.9\.9/],
    ['with the auto-claim question', { settings: { ...base, autoClaim: false }, autoClaimAsk: { pending: { at: now, count: 1 } } }, /Claim free games automatically/],
    ['with the site access box', { settings: { ...base, stores: { ...base.stores, gog: true } } }, /GOG needs access/],
    ['during the tour', { settings: base, tour: { step: 'check' } }],
  ]) {
    await rateState({ settings: base, ...extra });
    const banners = (await page.locator('#banners').textContent()) || '';
    check(`Rate card hidden ${name}`, (await rate.count()) === 0 && (shows ? shows.test(banners) : banners === ''), banners.slice(0, 50));
  }

  // The buttons.
  const press = async (name) => {
    await rate.getByRole('button', { name }).click();
    await page.waitForTimeout(500); // past the re-render that the stored answer causes
    return (await page.locator('#banners [role="status"]').textContent().catch(() => '')) || '';
  };
  await rateState({ settings: base });
  await press('Rate it');
  let opened = (await page.evaluate(() => window.__opened)).join(' ');
  check('"Rate it" opens the review page and never asks again', opened === REVIEWS && (await rateAsk())?.never === true && (await rate.count()) === 0, opened);

  await rateState();
  const before = Date.now();
  let note = await press('Not now');
  let ask = await rateAsk();
  opened = (await page.evaluate(() => window.__opened)).join(' ');
  check('"Not now" waits 60 days', ask?.asked === 1 && !ask.never && ask.snoozedUntil >= before + 60 * DAY && ask.snoozedUntil <= Date.now() + 60 * DAY && /60 days/.test(note) && !opened, `${JSON.stringify(ask)} ${note}`);
  await page.reload();
  await page.locator('#settingsRoot h2').first().waitFor({ state: 'attached' });
  check('…and the card stays away meanwhile', (await rate.count()) === 0);
  await rateState({ rateAsk: { asked: 1, snoozedUntil: now - 1 } });
  check('After 60 days it asks once more', (await rate.count()) === 1);
  note = await press('Not now');
  check('A second "Not now" is for good', (await rateAsk())?.never === true && /won't ask again/.test(note), note);

  await rateState();
  note = await press("Don't ask again");
  check('"Don\'t ask again" is for good', (await rateAsk())?.never === true && /won't ask again/.test(note), note);

  // Reset forgets the claims, not the answer; an unknown answer changes nothing.
  const replies = await page.evaluate(async () => [
    await chrome.runtime.sendMessage({ type: 'fgc:resetHistory' }),
    await chrome.runtime.sendMessage({ type: 'fgc:rateAnswer', answer: 'https://evil.example/' }),
  ]);
  ask = await rateAsk();
  check('Reset keeps the answer, and unknown answers are refused', replies[0]?.ok === true && replies[1]?.ok === false && ask?.never === true && ask.asked === 1, JSON.stringify([replies, ask]));

  // Clicking a notification leads to what it's about. openPopup is replaced: a headless browser has no toolbar.
  // win: the state of the user's window ('front', 'behind', 'minimized', or 'none' when only the claim window is there).
  const LUNA = 'https://luna.amazon.com/claims/linked-game/dp/1';
  const click = (noteId, { popupWorks = true, win = 'behind', windows = true } = {}) => sw.evaluate(async ({ noteId, popupWorks, win, windows, LUNA }) => {
    const went = [];
    const calls = [];
    let front = win === 'front';
    const W = chrome.windows;
    const was = { popup: chrome.action.openPopup, tab: chrome.tabs.create, getAll: W.getAll, last: W.getLastFocused, update: W.update, create: W.create };
    const own = { id: 7, focused: front, state: win === 'minimized' ? 'minimized' : 'maximized' };
    // Like Chrome: no popup in a window that isn't in front.
    chrome.action.openPopup = async (o) => { if (!popupWorks || !front || o?.windowId !== 7) throw new Error('no window'); went.push('popup'); };
    chrome.tabs.create = async ({ url }) => { went.push(url); };
    W.getAll = async () => (win === 'none' ? [] : [own]);
    W.getLastFocused = async () => own;
    W.update = async (winId, o) => { calls.push(`${winId} ${JSON.stringify(o)}`); setTimeout(() => { front = true; }, 200); };
    W.create = async ({ url, type }) => { if (!windows) throw new Error('no windows'); went.push(`${type} ${url}`); };
    await chrome.storage.local.set({ games: { prime: [
      { key: 'prime:linked', store: 'prime', title: 'Linked Game', status: 'available', url: LUNA },
      { key: 'prime:unsafe', store: 'prime', title: 'Unsafe', status: 'available', url: 'javascript:alert(1)' },
    ] } });
    await chrome.storage.session.remove('popupTab');
    // Only the background's own hint counts here, not an open popup that reads and removes it.
    let tab;
    const seen = (ch, area) => { if (area === 'session') tab = ch.popupTab?.newValue?.tab || tab; };
    chrome.storage.onChanged.addListener(seen);
    await chrome.notifications.create(noteId, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title: 't', message: 'm' });
    chrome.notifications.onClicked.dispatch(noteId);
    for (let i = 0; i < 20 && (await chrome.notifications.getAll())[noteId]; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 150));
    const cleared = !(await chrome.notifications.getAll())[noteId];
    chrome.storage.onChanged.removeListener(seen);
    Object.assign(chrome.action, { openPopup: was.popup });
    Object.assign(chrome.tabs, { create: was.tab });
    Object.assign(W, { getAll: was.getAll, getLastFocused: was.last, update: was.update, create: was.create });
    return { went: went.join(), cleared, tab, calls: calls.join() };
  }, { noteId, popupWorks, win, windows, LUNA });
  const popupPage = `chrome-extension://${id}/popup/popup.html?page`;
  const FOCUS = '7 {"focused":true}';
  for (const [noteId, target, tab, how = {}, calls = FOCUS] of [
    ['fgc-new', 'popup', 'games'], ['fgc-claimed', 'popup', 'history'], ['fgc-wheel', 'popup', 'history'], ['fgc-autoclaim', 'popup', 'games'], ['fgc-code-prime:linked', 'popup', 'games'],
    ['fgc-claimed', 'popup', 'history', { win: 'front' }, ''],
    ['fgc-claimed', 'popup', 'history', { win: 'minimized' }, '7 {"focused":true,"state":"normal"}'],
    ['fgc-claimed', `popup ${popupPage}`, 'history', { win: 'none' }, ''],
    ['fgc-new', `popup ${popupPage}`, 'games', { popupWorks: false }],
    ['fgc-new', popupPage, 'games', { win: 'none', windows: false }, ''],
    ['fgc-link-prime:linked', LUNA, undefined, {}, ''], ['fgc-link-prime:gone', 'popup', 'games'], ['fgc-link-prime:unsafe', 'popup', 'games'],
    ['fgc-login-gog', 'https://www.gog.com/', undefined, {}, ''], ['fgc-login-constructor', '', undefined, {}, ''], ['fgc-attn-999999', '', undefined, {}, ''], ['fgc-test', '', undefined, {}, ''],
  ]) {
    const r = await click(noteId, how);
    const right = noteId === 'fgc-login-gog' ? r.went.startsWith(target) : r.went === target;
    check(`Clicking ${noteId} ${JSON.stringify(how)} leads to ${target || 'nothing'}`, right && r.cleared && r.tab === tab && r.calls === calls, JSON.stringify(r));
  }

  // The popup opens at the tab the notification was about, once, and not long after the click.
  const shownTab = async (hint, query = '') => {
    await sw.evaluate((popupTab) => (popupTab ? chrome.storage.session.set({ popupTab }) : chrome.storage.session.remove('popupTab')), hint);
    const p = await ctx.newPage();
    await p.setViewportSize({ width: 900, height: 700 });
    await p.goto(`chrome-extension://${id}/popup/popup.html${query}`);
    await p.waitForTimeout(500);
    const r = await p.evaluate(async () => ({
      tab: document.querySelector('.tabs [aria-selected="true"]')['dataset'].tab,
      panels: [...document.querySelectorAll('.panel:not([hidden])')].map((x) => x.id).join(),
      left: Math.round(document.body.getBoundingClientRect().left), width: document.body.offsetWidth,
      hint: (await chrome.storage.session.get('popupTab')).popupTab,
    }));
    return { p, r };
  };
  await page.close(); // an open popup would read the hint first
  const at = Date.now();
  for (const [name, hint, want] of [
    ['a claimed game', { tab: 'history', at }, 'history'], ['no click', null, 'games'],
    ['an old click', { tab: 'history', at: at - 60_000 }, 'games'], ['an unknown tab', { tab: 'nope', at }, 'games'],
  ]) {
    const { p, r } = await shownTab(hint);
    check(`The popup after ${name} shows ${want}`, r.tab === want && r.panels === `tab-${want}` && !r.hint && r.width === 390, JSON.stringify(r));
    await p.close();
  }
  const { p: own, r: full } = await shownTab(null, '?page');
  check('Opened as a page it is centred', full.width === 560 && full.left === 170, JSON.stringify(full));
  await sw.evaluate(() => chrome.storage.session.set({ popupTab: { tab: 'history', at: Date.now() } }));
  await own.waitForTimeout(400);
  check('An open page follows the next click', await own.evaluate(() => document.querySelector('.tabs [aria-selected="true"]')['dataset'].tab) === 'history');

  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 2 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
