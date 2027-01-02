// The guided tour for new users, in the real popup on the normal build: every step, skipping it,
// going on after the popup closed, and that nobody else sees it.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { ROOT, WORK, launchOptions } = require('./helpers.cjs');

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

(async () => {
  const ext = path.join(WORK, 'ext-tour');
  fs.rmSync(ext, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'dist', 'chrome'), ext, { recursive: true });
  const profile = path.join(WORK, 'profile-tour');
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
  await sw.evaluate(() => chrome.alarms.clearAll());
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 390, height: 600 }); // the popup's own size
  page.on('pageerror', (e) => check('No errors', false, e.message));
  await page.goto(`chrome-extension://${id}/popup/popup.html`);

  // The guided tour.
  const tour = page.locator('#tour .tour');
  const title = async () => ((await tour.locator('h3').count()) ? tour.locator('h3').textContent() : '');
  const openWith = async (data) => {
    await sw.evaluate(async (d) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.remove(['tour', 'whatsNew', 'running', 'autoClaimAsk', 'lastRun']);
      const stores = Object.fromEntries(Object.keys(settings.stores).map((k) => [k, k === 'epic']));
      await chrome.storage.local.set({ claimed: {}, games: {}, attempts: {}, storeStatus: {}, ...d, settings: { ...settings, autoClaim: false, stores, welcomeDone: false, ...d.settings } });
    }, data);
    await page.reload();
    await page.locator('#settingsRoot .store-block').first().waitFor({ state: 'attached' });
    await page.waitForTimeout(300);
  };
  const saved = () => sw.evaluate(async () => { const s = await chrome.storage.local.get(['tour', 'settings']); return `${s.tour?.step || 'none'} ${s.settings.welcomeDone}`; });
  const go = async (name) => { await tour.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(400); };
  const marked = () => page.evaluate(() => [...document.querySelectorAll('.tour-here')].map((n) => n.id || n.dataset.tab || n.className).join());
  const openTabName = () => page.locator('.tabs [aria-selected="true"]').getAttribute('data-tab');

  await openWith({ claimed: { 'epic:old': { key: 'epic:old', store: 'epic', title: 'Old', url: 'https://store.epicgames.com/', how: 'claimed', at: Date.now() } } });
  check('Tour: not for someone with a history', (await title()) === '');
  await openWith({ settings: { welcomeDone: true } });
  check('Tour: not for someone who closed the welcome', (await title()) === '');

  await openWith({});
  check('Tour: a fresh install is asked first', (await title()) === 'Welcome!' && (await marked()) === '' && (await saved()) === 'none false');
  await go('Skip');
  check('Tour: Skip ends it for good', (await title()) === '' && (await saved()) === 'none true');

  await openWith({});
  await go('Show me around');
  check('Tour: 1 stores, in Settings', (await title()) === 'Pick your stores' && (await openTabName()) === 'settings' && (await marked()) === 'storesBox' && /Step 1 of 6/.test(await tour.textContent()));
  const visible = await page.evaluate(() => { const end = document.querySelector('main').getBoundingClientRect().bottom; return [...document.querySelectorAll('#storesBox .store-block')].filter((n) => n.getBoundingClientRect().top < end - 20).length; });
  check('Tour: several stores are in view, not just Epic', visible >= 4, `${visible}`);
  check('Tour: the new step has the focus', (await page.evaluate(() => document.activeElement.id)) === 'tourTitle');
  await page.locator('#settingsRoot .store-block > label.row', { hasText: 'GOG' }).first().locator('input.switch').check();
  await page.waitForTimeout(600);
  check('Tour: the real switches work, and the mark stays', (await marked()) === 'storesBox' && (await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings.stores.gog)) === true);
  await go('Next');
  check('Tour: 2 access, at the real button', (await title()) === 'Allow access' && /access/.test(await marked()) && /highlighted button/.test(await tour.textContent()));
  await page.reload();
  await page.waitForTimeout(700);
  check('Tour: goes on after the popup closed', (await title()) === 'Allow access' && /access/.test(await marked()) && (await openTabName()) === 'settings');
  await page.locator('#settingsRoot .store-block > label.row', { hasText: 'GOG' }).first().locator('input.switch').uncheck();
  await page.waitForTimeout(600);
  check('Tour: says when no access is missing', /all the access they need/.test(await tour.textContent()) && (await marked()) === '');
  await go('Next');
  check('Tour: 3 login, for the stores that are on', (await tour.locator('.tour-logins button').allTextContents()).join() === 'Epic Games' && /never asks for your password/.test(await tour.textContent()), (await tour.locator('.tour-logins button').allTextContents()).join());
  await go('Next');
  check('Tour: 4 check now', (await openTabName()) === 'games' && (await marked()) === 'runBtn' && !(await page.locator('#runBtn').isDisabled()));
  await go('Back');
  check('Tour: Back', (await title()) === 'Log in');
  await go('Next');
  await go('Next');
  const whole = await page.evaluate(() => { const r = document.getElementById('autoRow').getBoundingClientRect(); const m = document.querySelector('main').getBoundingClientRect(); return r.top >= m.top && r.bottom <= m.bottom; });
  check('Tour: 5 the whole switch is in view', whole);
  check('Tour: 5 automatic claiming stays the user\'s choice', (await marked()) === 'autoRow' && !(await page.locator('#autoRow input').isChecked()) && (await page.locator('#autoRow').isVisible()));
  await go('Next');
  check('Tour: 6 where to look later', (await openTabName()) === 'history' && (await marked()) === 'history' && (await tour.getByRole('link').count()) === 1 && (await tour.getByRole('button', { name: 'Skip' }).count()) === 0);
  await go('Done');
  check('Tour: Done ends it', (await title()) === '' && (await marked()) === '' && (await saved()) === 'none true');
  await page.reload();
  await page.waitForTimeout(600);
  check('Tour: stays away', (await title()) === '');
  await page.click('.tabs button[data-tab="settings"]');
  await page.getByRole('button', { name: 'Show the tour again' }).click();
  await page.waitForTimeout(400);
  check('Tour: again from Settings', (await title()) === 'Pick your stores' && (await marked()) === 'storesBox');
  await go('Skip');

  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 2 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
