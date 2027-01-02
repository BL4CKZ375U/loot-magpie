// Loot Magpie — background script (service worker in Chrome, event page in Firefox).
import {
  claimsItself,
  STORES,
  STORE_ORDER,
  INTERVALS,
  MAX_ATTEMPTS,
  RETRY_AFTER_MS,
  LOGIN_BACKOFF_MS,
  EPIC_PAUSE_MS,
  FAB_PAUSE_MS,
  EPIC_LIMIT_MS,
  ITCH_MAX_PER_CHECK,
  ITCH_PAUSE_MS,
  STOVE_PAUSE_MS,
  STEAM_REFUSED_MS,
  STEAM_RENEW_MS,
  RETRY_SOON_MIN,
  UNAVAILABLE_MS,
  PRIME_DESTINATIONS,
  RATE_SNOOZE_MS,
  RATE_MAX_ASKS,
  originsFor,
  adoptNewDefaults,
  claimUrl,
  isStoreUrl,
  safeRedeemUrl,
  safeImage,
  safeLink,
} from './shared/constants.js';
import { skipReason, waitsForPrice } from './shared/filters.js';
import { storedText, storeName, storeShort, t, tn } from './shared/i18n.js';
import { discover } from './stores.js';
import { steamOwnedApps } from './stores/steam.js';
import { verifySteam, verifyGogGiveaway } from './stores/verify.js';
import { api, local, session, getAll, patch, log, updateStoreStatus, mergeSettings } from './background/storage.js';
import { endingSoon, missedCheck, orderWait, plannedTime, recentOrders, unlockTime } from './background/schedule.js';
import { keepAlive, sleepAwake, pending, lookupTask, focusTab, userWindow, closeClaimWindow, runTask } from './background/tabs.js';

const ALARM_PERIODIC = 'fgc-check';
const ALARM_SOON = 'fgc-soon';
const ALARM_UNLOCK = 'fgc-unlock'; // an announced free Epic game starts
const ALARM_RETRY = 'fgc-retry'; // a store couldn't be reached

/* -------------------------------------------------------------- schedule */

async function setupAlarm(settings, { reset = false } = {}) {
  const minutes = INTERVALS[settings.interval]?.minutes || 0;
  const existing = await api.alarms.get(ALARM_PERIODIC);
  if (!minutes) {
    if (existing) await api.alarms.clear(ALARM_PERIODIC);
    return;
  }
  if (settings.interval === 'weekly') {
    // The hour is compared too: summer time moves it. One that's due or overdue is left to fire.
    const at = existing && new Date(existing.scheduledTime);
    const same = at && at.getDay() === settings.weeklyDay && at.getHours() === settings.dailyHour;
    if (existing && existing.periodInMinutes === minutes && same && !reset) return;
    await api.alarms.create(ALARM_PERIODIC, { when: plannedTime(settings), periodInMinutes: minutes });
    return;
  }
  if (settings.interval === 'daily') {
    const hour = Number(settings.dailyHour) || 0;
    const sameHour = existing && new Date(existing.scheduledTime).getHours() === hour;
    if (existing && existing.periodInMinutes === 1440 && sameHour && !reset) return;
    await api.alarms.create(ALARM_PERIODIC, { when: plannedTime(settings), periodInMinutes: 1440 });
    return;
  }
  if (existing && existing.periodInMinutes === minutes && !reset) return;
  await api.alarms.create(ALARM_PERIODIC, { delayInMinutes: minutes, periodInMinutes: minutes });
}

/** Sets the check for the next announced Epic game, if checks run on a schedule at all. */
async function setupUnlock({ missed = false } = {}) {
  const { settings, games } = await getAll();
  const wanted = settings.stores.epic && INTERVALS[settings.interval]?.minutes;
  const planned = (await api.alarms.get(ALARM_UNLOCK))?.scheduledTime;
  const when = wanted ? unlockTime(games.epic || [], { planned, missed }) : 0;
  if (!when) await api.alarms.clear(ALARM_UNLOCK);
  else if (when !== planned) await api.alarms.create(ALARM_UNLOCK, { when });
}

const runSoon = (delayMinutes = 1) => api.alarms.create(ALARM_SOON, { delayInMinutes: delayMinutes });

api.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  let { settings } = await getAll();
  const { newDefaults } = await local.get('newDefaults');
  if (reason === 'update' && !newDefaults) settings = adoptNewDefaults(settings);
  await patch({ settings, newDefaults: true });
  // "What's new" in the popup, once, after an update to a new version (not on install).
  const m = api.runtime.getManifest();
  const version = /** @type {any} */ (m).version_name || m.version;
  if (reason === 'update' && previousVersion && previousVersion !== m.version) await patch({ whatsNew: { version, at: Date.now() } });
  await setupAlarm(settings, { reset: true });
  await setupUnlock({ missed: true });
  // 2.1.0-rc.5 and earlier could start this pause by mistake; a real one is found again in one try.
  if (reason === 'update') await local.remove('epicLimitUntil');
  // Leave time to log in to the stores before the first automatic check.
  if (reason === 'install') await runSoon(10);
  updateBadge();
});

api.runtime.onStartup.addListener(async () => {
  const { settings } = await getAll();
  await setupAlarm(settings);
  await setupUnlock({ missed: true });
  // A check that was due while the browser was closed is made up for, also with "at browser
  // start" off (Firefox forgets alarms, and a weekly one would be a week late).
  const { lastFull } = await local.get('lastFull');
  const missed = missedCheck(settings, lastFull);
  if (settings.interval !== 'manual' && (settings.runOnStartup || settings.interval === 'startup' || missed)) await runSoon(1);
});

// At browser start an overdue periodic alarm and the startup run ('fgc-soon', 1 min)
// both fire; a quick first run would finish before the second starts, so a failing
// item would use two of its three attempts within a minute.
const MIN_GAP_MS = 10 * 60_000;
let unlocking = false; // the Epic-only check below is running
api.alarms.onAlarm.addListener(async (alarm) => {
  if (![ALARM_PERIODIC, ALARM_SOON, ALARM_UNLOCK, ALARM_RETRY].includes(alarm.name)) return;
  const { lastRun } = await local.get('lastRun');
  const sinceLast = Date.now() - (lastRun?.at || 0);
  const wait = sinceLast >= 0 && sinceLast < MIN_GAP_MS ? MIN_GAP_MS - sinceLast : 0;
  if (alarm.name === ALARM_UNLOCK) return checkUnlocked(wait);
  if (alarm.name === ALARM_RETRY) return retryUnreachable();
  // An Epic-only check doesn't replace a check of all stores: a weekly one would be a week late.
  if (unlocking) return runSoon(5);
  if (wait && [ALARM_UNLOCK, ALARM_RETRY].includes(lastRun.trigger)) return runSoon(Math.max(1, Math.ceil(wait / 60_000)));
  if (!wait) runAll(alarm.name);
});

/** The stores that couldn't be reached a quarter of an hour ago, once more. After that, the next check has to do. */
async function retryUnreachable() {
  const { retryStores = [] } = await local.get('retryStores');
  await local.remove('retryStores');
  const { settings } = await getAll();
  const only = STORE_ORDER.filter((s) => retryStores.includes(s) && settings.stores[s]);
  if (only.length && INTERVALS[settings.interval]?.minutes) await runAll(ALARM_RETRY, { only });
}

/** An announced Epic game has started: checks Epic only, or later if a check is running or just ran. */
async function checkUnlocked(wait) {
  const { settings } = await getAll();
  if (!settings.stores.epic || !INTERVALS[settings.interval]?.minutes) return;
  let ran = false;
  if (!wait && !busy) {
    unlocking = true;
    try {
      ran = await runAll(ALARM_UNLOCK, { only: ['epic'] });
    } finally {
      unlocking = false;
    }
  }
  if (ran) await setupUnlock(); // when Epic couldn't be read, that is another look in an hour
  else await api.alarms.create(ALARM_UNLOCK, { when: Date.now() + (wait || 5 * 60_000) });
}

/* ----------------------------------------------------------- permissions */

async function hasAccess(store) {
  const origins = originsFor(store);
  if (!origins.length) return true;
  try {
    return await api.permissions.contains({ origins });
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------- messages */

// Messages come from two places only: the popup (an extension page) and the page
// scripts this extension injected into its own claim tabs. Other extensions and
// web pages can't reach onMessage at all; the checks below also keep a page script
// from using popup commands, or from speaking for a different tab or store.
const EXTENSION_ORIGIN = api.runtime.getURL('');

const fromPopup = (sender) =>
  sender?.id === api.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(EXTENSION_ORIGIN);

async function taskForSender(sender) {
  if (sender?.id !== api.runtime.id || !sender.tab || typeof sender.url !== 'string') return null;
  const task = await lookupTask(sender.tab.id);
  // The frame must be on the task's own store (not, say, an embedded third-party frame).
  return task && isStoreUrl(sender.url, task.store) ? task : null;
}

function pendingForSender(msg, sender) {
  const p = typeof msg?.taskId === 'string' ? pending.get(msg.taskId) : null;
  return p && sender?.tab && p.tabId === sender.tab.id && isStoreUrl(sender.url, p.task.store) ? p : null;
}

const clip = (v, n = 300) => String(v ?? '').slice(0, n);

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(sendResponse).catch((e) => sendResponse({ error: e.message }));
  return true;
});

async function handleMessage(msg, sender) {
  if (!msg || typeof msg.type !== 'string') return null;
  if (fromPopup(sender)) return handlePopupMessage(msg);

  switch (msg.type) {
    // ---- from page scripts in claim tabs
    case 'fgc:hello': {
      const task = await taskForSender(sender);
      if (!task) return null;
      const p = pending.get(task.id);
      if (p) p.hello = true; // checked in: the tab is on the store page (see runTask)
      // The frame that needed the user has loaded a new page: Cloudflare's check was passed.
      if (p && p.waitingFrame === sender.frameId) await attentionDone(p);
      // Only what the page script needs: no settings, other games, codes or history.
      return { id: task.id, store: task.store, mode: task.mode, item: task.item || null, data: task.data || null };
    }
    case 'fgc:heartbeat': {
      const p = pendingForSender(msg, sender);
      // After a security check, keep a short grace period so a check solved near the
      // end of its 10 minutes can still finish the claim (capped at 15 minutes).
      if (p?.attention) p.deadline = Math.max(p.deadline, Math.min(Date.now() + 90_000, p.attentionAt + 15 * 60_000));
      return { ok: !!p };
    }
    case 'fgc:log': {
      const p = pendingForSender(msg, sender);
      if (p) await log(`[${p.task.store}] ${clip(msg.msg)}`);
      return { ok: !!p };
    }
    case 'fgc:attention': {
      const p = pendingForSender(msg, sender);
      if (!p) return { ok: false };
      const reason = Object.hasOwn(ATTENTION, msg.reason) ? msg.reason : 'captcha';
      const waiting = p.waitingFrame !== undefined;
      p.reason = reason;
      // Some checks come back however often they're passed: don't hold up the other stores for them.
      if (reason === 'captcha' && !waiting && (p.checks = (p.checks || 0) + 1) > MAX_CHECKS) {
        p.resolve({ status: 'needsAttention', message: 'The security check keeps coming back', blocked: true });
        return { ok: false };
      }
      p.deadline = Math.max(p.deadline, Date.now() + 10 * 60_000);
      showBanner(p.tabId, reason);
      p.waitingFrame = sender.frameId;
      if (!p.attention) p.attentionAt = Date.now();
      p.attention = true;
      if (!waiting) {
        await log(`[${p.task.store}] needs you: ${reason}`);
        try {
          await focusTab(p.tabId, { muted: false });
        } catch {}
        notify(
          `fgc-attn-${p.tabId}`,
          t('needsYou', storeName(p.task.store)),
          t(ATTENTION[reason])
        );
      }
      return { ok: true };
    }
    case 'fgc:attentionDone': {
      const p = pendingForSender(msg, sender);
      if (p && p.waitingFrame === sender.frameId) await attentionDone(p);
      return { ok: !!p };
    }
    case 'fgc:ordering': {
      const p = pendingForSender(msg, sender);
      if (p) await countOrder(p);
      return { ok: !!p };
    }
    case 'fgc:result': {
      const p = pendingForSender(msg, sender);
      if (p) {
        p.resolve(cleanResult(msg.result, p.task.store));
        if (msg.result?.status === 'claimed') await countOrder(p); // also when you pressed the button yourself
      }
      return { ok: !!p };
    }
    default:
      return null;
  }
}

/** Remembers when an Epic order was placed, once per claim. In storage, so a restarted worker or browser still knows. */
async function countOrder(p) {
  if (p.task.store !== 'epic' || p.task.mode !== 'claim' || p.ordered) return;
  p.ordered = true;
  const { epicOrders } = await local.get('epicOrders');
  await patch({ epicOrders: [...recentOrders(epicOrders), Date.now()] });
}

/** Shows the "needs you" bar in a claim tab, or takes it away (no reason). */
// Why a page script can ask for the user, and the message for each.
const MAX_CHECKS = 3; // security checks in one claim
const ATTENTION = { captcha: 'attnCaptcha', epicGate: 'attnEpicGate', fabEula: 'attnFabEula', stoveTerms: 'attnStoveTerms' };

function showBanner(tabId, reason = '') {
  api.tabs.sendMessage(tabId, { type: 'fgc:banner', reason }, { frameId: 0 }).catch(() => {});
}

/** The user has done what the claim tab asked for: the claim carries on. */
async function attentionDone(p) {
  p.waitingFrame = undefined;
  showBanner(p.tabId);
  api.notifications.clear(`fgc-attn-${p.tabId}`);
  await log(`[${p.task.store}] thanks, carrying on`);
}

async function handlePopupMessage(msg) {
  switch (msg.type) {
    case 'fgc:runNow':
      runAll('manual', { force: true });
      return { ok: true };
    case 'fgc:claim':
      if (typeof msg.key === 'string') claimOne(msg.key);
      return { ok: true };
    case 'fgc:loggedIn': {
      // "I've logged in, continue": re-check one store now, or at the end of the running check.
      const store = typeof msg.store === 'string' && Object.hasOwn(STORES, msg.store) ? msg.store : null;
      if (!store || STORES[store].notifyOnly) return { ok: false };
      if (busy) {
        recheckAfterLogin.add(store);
        return { ok: true, queued: true };
      }
      runAll('manual', { force: true, only: [store] });
      return { ok: true, queued: false };
    }
    case 'fgc:otherAccount': {
      // Another account in this store: what the last one claimed stays in the history, under a name
      // no game on the list has, and every game is looked at afresh.
      const store = typeof msg.store === 'string' && Object.hasOwn(STORES, msg.store) ? msg.store : null;
      if (!store || STORES[store].notifyOnly || busy) return { ok: false };
      const { claimed, attempts } = await getAll();
      const mine = (key) => key.startsWith(`${store}:`);
      const moved = Object.entries(claimed).map(([key, c]) => (mine(key) && !key.includes('@') ? [`${key}@${c.at}`, c] : [key, c]));
      await patch({ claimed: Object.fromEntries(moved), attempts: Object.fromEntries(Object.entries(attempts).filter(([key]) => !mine(key))) });
      if (store === 'epic') await local.remove(['epicLimitUntil', 'epicOrders']);
      if (store === 'steam') await local.remove('steamRenewedAt');
      runAll('manual', { force: true, only: [store] });
      return { ok: true };
    }
    case 'fgc:redeemCode':
      if (typeof msg.code === 'string') redeemCode(msg.code);
      return { ok: true };
    case 'fgc:saveSettings': {
      const settings = mergeSettings(msg.settings);
      await patch({ settings });
      await setupAlarm(settings, { reset: !!msg.intervalChanged });
      await setupUnlock({ missed: true });
      updateBadge();
      return { ok: true };
    }
    case 'fgc:testNotify': {
      const error = await notify('fgc-test', t('testTitle'), t('testText'));
      return error ? { ok: false, error: error.slice(0, 160) } : { ok: true };
    }
    case 'fgc:dismissWhatsNew':
      await local.remove('whatsNew');
      return { ok: true };
    case 'fgc:autoClaimAnswer':
      return answerAutoClaimAsk(msg.answer);
    case 'fgc:rateAnswer':
      return answerRateAsk(msg.answer);
    case 'fgc:resetHistory':
      await patch({ claimed: {}, attempts: {}, storeStatus: {}, log: [], seen: {}, reminded: {} });
      await local.remove(['retryStores', 'steamRenewedAt', 'epicLimitUntil', 'epicOrders', 'steamWaitUntil']);
      updateBadge();
      return { ok: true };
    case 'fgc:refreshBadge':
      updateBadge();
      return { ok: true };
    default:
      return null;
  }
}

const RESULT_STATUSES = new Set([
  'ok', 'claimed', 'owned', 'notLoggedIn', 'noPrime', 'linkRequired', 'unavailable', 'external', 'notFree',
  'needsAttention', 'timeout', 'cancelled', 'error', 'notOwned', 'limited',
]);

/** A page script's result, reduced to known fields and plain values. */
function cleanResult(r, store) {
  if (!r || typeof r !== 'object') return { status: 'error', message: 'Empty result' };
  const out = {
    status: RESULT_STATUSES.has(r.status) ? r.status : 'error',
    message: clip(r.message),
    keepOpen: r.keepOpen === true,
  };
  if (typeof r.title === 'string' && r.title.trim()) out.title = clip(r.title, 200);
  if (typeof r.prize === 'string') out.prize = clip(r.prize, 80); // IndieGala's wheel
  if (typeof r.code === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(r.code)) out.code = r.code;
  if (typeof r.redeemUrl === 'string') out.redeemUrl = r.redeemUrl;
  if (Array.isArray(r.items)) {
    out.items = r.items.slice(0, 200).filter((i) => i && typeof i === 'object' && typeof i.title === 'string').map((i) => ({
      id: typeof i.id === 'string' ? clip(i.id, 120) : undefined,
      title: clip(i.title, 200),
      // Links to anywhere but the store itself are dropped: they'd be opened and scripted.
      url: isStoreUrl(i.url, store) ? i.url : undefined,
      image: safeImage(i.image),
      description: clip(i.description, 300),
      endDate: typeof i.endDate === 'string' ? clip(i.endDate, 40) : null,
      status: ['available', 'owned', 'upcoming'].includes(i.status) ? i.status : undefined,
      claimed: i.claimed === true,
      note: clip(i.note, 120),
      mode: ['internal', 'external', 'giveaway', 'product'].includes(i.mode) ? i.mode : undefined,
      destination: PRIME_DESTINATIONS[i.destination] ? i.destination : undefined,
      productId: typeof i.productId === 'string' ? clip(i.productId, 80) : undefined,
      worth: Number.isFinite(i.worth) && i.worth > 0 ? i.worth : undefined,
      rating: Number.isFinite(i.rating) && i.rating > 0 && i.rating <= 100 ? i.rating : undefined,
      adult: i.adult === true,
    }));
  }
  return out;
}

/* ------------------------------------------------------------ the runner */

let busy = false;
let runStartedAt = 0;
// `waitUntil` + `waitStore`: a pause the popup counts down ("Waiting 41 s before …").
const setRunning = (message, extra = {}) => patch({ running: { startedAt: runStartedAt, message, ...extra } });

async function withBusy(fn) {
  await booted;
  if (busy) return false;
  busy = true;
  runStartedAt = Date.now();
  keepAlive(true);
  try {
    await fn();
  } catch (e) {
    await log(`Run failed: ${e.message}`, 'error');
  } finally {
    await patch({ running: null });
    await closeClaimWindow();
    keepAlive(false);
    busy = false;
    updateBadge();
  }
  return true;
}

// Stores the user said they have just logged in to, while a run was busy: re-checked
// at the end of that run (see the "I've logged in, continue" banner button).
const recheckAfterLogin = new Set();

function runAll(trigger, { force = false, only = null } = {}) {
  return withBusy(async () => {
    const { settings, games: lists } = await getAll();
    const ctx = { force, claimed: [], newItems: [], lastEpicClaimAt: 0, lastFabClaimAt: 0, lastItchClaimAt: 0, lastStoveClaimAt: 0, itchTabs: 0 };
    await setRunning(t('checkingStores'));
    if (!only) await patch({ lastFull: Date.now() });
    if (trigger === ALARM_RETRY) await log(`Checking ${only.map((s) => STORES[s].name).join(', ')} once more: not reached before`);
    else if (trigger === ALARM_UNLOCK) await log('Checking Epic: an announced free game has started');
    else await log(only ? `Checking ${only.map((s) => STORES[s].name).join(', ')} again (you asked for it)` : `Check started (${trigger === 'manual' ? 'manual' : 'scheduled'})`);

    // Look up every store's list at once: these are background requests to different
    // sites, with no tabs. Claims, scan tabs and the pauses between claims stay one
    // at a time, in store order, as before.
    ctx.discovered = new Map();
    ctx.unreachable = new Set();
    ctx.listed = new Set(); // stores whose turn has written their list
    // After Steam refused a check, only "Check now" asks it again for a while.
    const { steamWaitUntil = 0 } = await local.get('steamWaitUntil');
    const steamWaits = () => !ctx.force && steamWaitUntil > Date.now();
    const stores = (only || STORE_ORDER).filter((s) => settings.stores[s]);
    await Promise.all(
      stores.map(async (store) => {
        if (!(await hasAccess(store)) || (store === 'steam' && steamWaits())) return;
        const found = (async () => discover[store](settings, lists[store]))().then(
          // async wrapper: some lookups (Prime, Fab) answer straight away, not with a promise
          (value) => ({ value }),
          (error) => ({ error })
        );
        ctx.discovered.set(store, found);
        found.then((f) => showEarly(store, f, ctx)).catch(() => {});
      })
    );

    const checkStore = async (store) => {
      if (!settings.stores[store]) return;
      if (!(await hasAccess(store))) {
        await updateStoreStatus(store, 'noAccess', 'Site access not granted');
        return;
      }
      if (store === 'steam' && steamWaits()) {
        await log('[steam] not checked: Steam refused the last check, so it gets a day of rest. "Check now" still asks');
        return;
      }
      try {
        await processStore(store, settings, ctx);
        // With games only listed, an automatic check doesn't spin either; "Check now" does.
        if (store === 'indiegala' && settings.indiegalaWheel && (ctx.force || claimsItself('indiegala', settings))) await spinWheel(settings);
      } catch (e) {
        const refused = store === 'steam' && [403, 429].includes(e.status);
        if (refused) await patch({ steamWaitUntil: Date.now() + STEAM_REFUSED_MS });
        await updateStoreStatus(store, refused ? 'refused' : 'error', e.message, e.unreachable ? 'unreachable' : /security check/.test(e.message) ? 'security' : 'unknown');
        if (e.unreachable) ctx.unreachable.add(store);
        await log(`[${store}] ${e.message}`, 'error');
      }
    };
    for (const store of only || STORE_ORDER) {
      recheckAfterLogin.delete(store); // checked now; no need to repeat it at the end
      await checkStore(store);
    }
    // Logged in while this run was going: check those stores again, past the login pause.
    while (recheckAfterLogin.size) {
      const [store] = recheckAfterLogin;
      recheckAfterLogin.delete(store);
      await log(`[${store}] checking again (you logged in)`);
      const forced = ctx.force;
      ctx.force = true;
      await checkStore(store);
      ctx.force = forced;
    }

    await patch({ lastRun: { at: Date.now(), trigger, claimed: ctx.claimed.length } });
    if (trigger !== ALARM_RETRY && ctx.unreachable.size && INTERVALS[settings.interval]?.minutes) {
      await patch({ retryStores: [...ctx.unreachable] });
      await api.alarms.create(ALARM_RETRY, { delayInMinutes: RETRY_SOON_MIN });
      await log(`Checking ${[...ctx.unreachable].join(', ')} again in ${RETRY_SOON_MIN} minutes`);
    }
    await log(`Check finished: ${ctx.claimed.length} new game(s) claimed`);

    if (ctx.claimed.length && settings.notifyClaimed) {
      notify(
        'fgc-claimed',
        tn('claimedGames', ctx.claimed.length),
        ctx.claimed.map((i) => `${i.title} (${storeShort(i.store)})`).join('\n')
      );
    }
    if (ctx.newItems.length && settings.notifyNew) {
      notify(
        'fgc-new',
        tn('newGames', ctx.newItems.length),
        ctx.newItems.slice(0, 6).map((i) => `${i.title} (${storeShort(i.store)})`).join('\n')
      );
    }
    await remindEnding(ctx);
    await askAutoClaim(trigger);
  });
}

/** Once per game, within its last day: a reminder of what is still unclaimed. Part of "new free games". */
async function remindEnding(ctx) {
  const { settings, games, claimed, ignored, attempts } = await getAll();
  if (!settings.notifyNew) return;
  const open = STORE_ORDER.filter((s) => settings.stores[s]).flatMap((s) => games[s] || [])
    .filter((i) => ['available', 'manual'].includes(i.status) && !i.regionLocked && !claimed[i.key] && !ignored[i.key] && !skipReason(i, settings))
    .filter((i) => !['unavailable', 'notFree'].includes(attempts[i.key]?.status))
    .filter((i) => i.store !== 'prime' || settings.primeDestinations[i.destination || 'aga']);
  const { due, reminded } = endingSoon(open, (await local.get('reminded')).reminded);
  await patch({ reminded });
  const fresh = due.filter((i) => !ctx.newItems.some((n) => n.key === i.key)); // just announced as new
  if (!fresh.length) return;
  notify(
    'fgc-ending',
    tn('endingGames', fresh.length),
    fresh.slice(0, 6).map((i) => `${i.title} (${storeShort(i.store)})`).join('\n')
  );
}

/* ------------------------------------------------ "claim automatically?" */
// With automatic claiming off, a check that leaves free games waiting asks the user,
// in the popup, whether to turn it on. "Not now" waits a few days; "Don't ask again"
// is for good (Settings still has the switch).
const ASK_SNOOZE_MS = 3 * 24 * 3600_000;

async function askAutoClaim(trigger) {
  const { settings, games, claimed, ignored } = await getAll();
  const { autoClaimAsk: ask = {} } = await local.get('autoClaimAsk');
  if (settings.autoClaim || ask.never) return;
  if (Date.now() < (ask.snoozedUntil || 0)) return;
  // Only what turning it on would claim: not the stores set to "Only list".
  const waiting = STORE_ORDER.filter((s) => settings.stores[s] && claimsItself(s, { ...settings, autoClaim: true }))
    .flatMap((s) => games[s] || [])
    .filter((g) => g.status === 'available' && !g.regionLocked && !skipReason(g, settings) && !claimed[g.key] && !ignored[g.key]).length;
  if (!waiting) {
    if (ask.pending) await patch({ autoClaimAsk: { ...ask, pending: null } });
    return;
  }
  await patch({ autoClaimAsk: { ...ask, pending: { at: Date.now(), count: waiting } } });
  // A scheduled check runs with the popup closed: say so once, not on every check.
  if (!ask.pending && trigger !== 'manual') {
    notify(
      'fgc-autoclaim',
      tn('gamesWaiting', waiting),
      t('waitingText')
    );
  }
}

async function answerAutoClaimAsk(answer) {
  const { autoClaimAsk: ask = {} } = await local.get('autoClaimAsk');
  if (answer === 'on') {
    const { settings } = await getAll();
    await patch({ settings: { ...settings, autoClaim: true }, autoClaimAsk: { ...ask, pending: null } });
    await log('Automatic claiming turned on');
    runAll('manual', { force: true }); // claim what's waiting now; the popup shows the progress
  } else if (answer === 'later') {
    await patch({ autoClaimAsk: { ...ask, pending: null, snoozedUntil: Date.now() + ASK_SNOOZE_MS } });
  } else if (answer === 'never') {
    await patch({ autoClaimAsk: { ...ask, pending: null, never: true } });
  } else {
    return { ok: false };
  }
  return { ok: true };
}

/** The popup's "rate us" card: only "Not now" lets it ask again, and only once more. */
async function answerRateAsk(answer) {
  if (!['rate', 'later', 'never'].includes(answer)) return { ok: false };
  const { rateAsk: ask = {} } = await local.get('rateAsk');
  const asked = (ask.asked || 0) + 1;
  const again = answer === 'later' && asked < RATE_MAX_ASKS;
  await patch({ rateAsk: again ? { asked, snoozedUntil: Date.now() + RATE_SNOOZE_MS } : { asked, never: true } });
  return { ok: true };
}

// The game lists are read-modify-written by several stores at once (see runAll's early
// lists): one write at a time, or a store's list could overwrite another's.
let gamesQueue = Promise.resolve();
function writeStoreList(store, items) {
  // Links and images from feeds and pages: https only, nothing else is kept.
  for (const item of items) {
    item.url = safeLink(item.url);
    item.image = safeImage(item.image);
  }
  const list = dedupe(items.filter((i) => i.url));
  const write = gamesQueue.then(async () => {
    const { games = {} } = await local.get('games');
    games[store] = list;
    await patch({ games });
    if (store === 'epic') await setupUnlock().catch(() => {}); // the list counts, not the alarm
  });
  gamesQueue = write.catch(() => {});
  return write.then(() => list);
}

/**
 * Shows a store's list in the popup as soon as its lookup is done, before its turn
 * to claim comes (claims still go store by store). Page scans (Prime, Fab) only come
 * at the store's turn: until then their previous scan stays listed.
 */
async function showEarly(store, found, ctx) {
  if (found.error || ctx.listed.has(store)) return;
  const { games = {}, seen = {} } = await local.get(['games', 'seen']);
  if (ctx.listed.has(store)) return; // its turn came meanwhile: that list is newer
  const previousScanned = found.value.scan ? (games[store] || []).filter((i) => i.scanned) : [];
  const items = (found.value.items || []).map((i) => ({ ...i, firstSeen: seen[i.key] || Date.now() }));
  if (!items.length && !previousScanned.length) return;
  await writeStoreList(store, items.concat(previousScanned));
}

function canTryAgain(attempt) {
  if (!attempt) return true;
  if (['external', 'linkRequired'].includes(attempt.status)) return false;
  if (attempt.status === 'unavailable') return Date.now() - attempt.at > UNAVAILABLE_MS;
  if (attempt.count < MAX_ATTEMPTS) return true;
  return Date.now() - attempt.at > RETRY_AFTER_MS; // a fresh round once a day
}

/** One tab and one notification are enough: the other Prime games for the same store wait too, untried. */
async function markLinkNeeded(item, list, message) {
  const { attempts, claimed } = await getAll();
  const others = list.filter((i) => i.key !== item.key && i.status === 'available' && i.destination === item.destination && !claimed[i.key]);
  for (const i of others) attempts[i.key] = { count: MAX_ATTEMPTS, at: Date.now(), status: 'linkRequired', message: message || '' };
  await patch({ attempts });
  await log(`[prime] link your ${PRIME_DESTINATIONS[item.destination] || 'store'} account to Amazon, then click Check now${others.length ? `; ${others.length} more wait for it` : ''}`);
}

/** Prime games that waited for a linked account get another try (of one destination, or all). */
async function forgetLinkNeeded(destination = '') {
  const { attempts, games } = await getAll();
  const waiting = (games.prime || []).filter((i) => attempts[i.key]?.status === 'linkRequired' && (!destination || i.destination === destination));
  if (!waiting.length) return;
  for (const i of waiting) delete attempts[i.key];
  await patch({ attempts });
}

async function processStore(store, settings, ctx) {
  const state = await getAll();
  const st = state.storeStatus[store];
  const loginBackoff = !ctx.force && st?.status === 'notLoggedIn' && Date.now() - st.at < LOGIN_BACKOFF_MS;

  await setRunning(t('checkingStore', storeName(store)));
  // Started at the beginning of the run (see runAll); a re-check looks again.
  const early = ctx.discovered?.get(store);
  ctx.discovered?.delete(store);
  const found = early ? await early : { value: await discover[store](settings, state.games[store]) };
  if (found.error) throw found.error;
  const res = found.value;
  let items = res.items || [];
  for (const err of res.errors || []) await log(`[${store}] ${err}`, 'error');
  if (store === 'steam') {
    await local.remove('steamWaitUntil'); // it answered
    await markSteamOwned(items);
  }

  let stop = false;
  let scanError = '';
  const previousScanned = (state.games[store] || []).filter((i) => i.scanned);
  if (res.scan && !loginBackoff) {
    const r = await runTask({ store, mode: 'scan', url: res.scan.url }, { timeout: 90_000 });
    const scanned = normalizeScanned(store, r.items || []);
    if (r.status === 'ok') {
      items = items.concat(scanned);
    } else if (r.status === 'notLoggedIn') {
      stop = true;
      await markLoggedOut(store, r.message);
      items = items.concat(scanned.length ? scanned : previousScanned);
    } else if (r.status === 'noPrime') {
      stop = true;
      await updateStoreStatus(store, 'noPrime', 'This Amazon account has no Prime membership');
      await log(`[${store}] this Amazon account has no Prime membership`, 'error');
    } else {
      scanError = r.message || r.status;
      await log(`[${store}] scan: ${scanError}`, 'error');
      items = items.concat(previousScanned);
    }
  } else if (res.scan) {
    items = items.concat(previousScanned);
  }

  // The same game from GamerPower and from itch.io's own list: once is enough.
  if (store === 'other' && settings.stores.itch) {
    const own = new Set([...(state.games.itch || []), ...Object.values(state.claimed).filter((c) => c.store === 'itch')].map((i) => slugify(i.title)));
    items = items.filter((i) => !(/itch\.io/.test(i.note) && own.has(slugify(i.title))));
  }

  // When each item was first seen, for "New" tags and notifications.
  const { seen = {} } = await local.get('seen');
  const firstRun = Object.keys(seen).length === 0;
  for (const item of items) {
    if (!seen[item.key]) {
      if (waitsForPrice(item, settings)) { // announced once its price is known, if it isn't skipped then
        item.firstSeen = Date.now();
        continue;
      }
      seen[item.key] = Date.now();
      if (!firstRun && ['available', 'manual', 'upcoming'].includes(item.status) && !item.regionLocked && !skipReason(item, settings) && !state.claimed[item.key]) {
        ctx.newItems.push(item);
      }
    }
    item.firstSeen = seen[item.key];
  }
  // Forget this store's keys that left its list long ago, so `seen` doesn't grow forever.
  const current = new Set(items.map((i) => i.key));
  for (const [key, at] of Object.entries(seen)) {
    if (key.startsWith(`${store}:`) && !current.has(key) && Date.now() - at > SEEN_KEEP_MS) delete seen[key];
  }
  await patch({ seen });

  // "Ended" or "not free" was about an earlier giveaway of the same game: try the new one.
  // itch.io and STOVE number their sales. Elsewhere it's a new one when it ends on another day.
  const { attempts } = await getAll();
  const oldSale = items.filter((i) => i.saleId && attempts[i.key]?.saleId && attempts[i.key].saleId !== i.saleId)
    .concat(items.filter((i) => !i.saleId && Math.abs(Date.parse(i.endDate) - Date.parse(attempts[i.key]?.ends)) > 86_400_000));
  if (oldSale.length) {
    for (const i of oldSale) delete attempts[i.key];
    await patch({ attempts });
  }

  const list = await writeStoreList(store, items);
  ctx.listed?.add(store);

  if (stop) return;
  if (loginBackoff) {
    await log(`[${store}] not claiming: waiting for you to log in`);
    return;
  }
  // A failed page scan shows as an error in the popup, not as a healthy store.
  await updateStoreStatus(store, scanError ? 'error' : 'ok', scanError ? `Page scan failed: ${scanError}` : '');
  if (STORES[store].notifyOnly) return;
  // Games only listed, for all stores or for this one: nothing is claimed by a check, scheduled
  // or manual; the Claim button on a game (claimOne) is the only way to claim then.
  if (!claimsItself(store, settings)) return;
  if (store === 'epic') {
    const { epicLimitUntil } = await local.get('epicLimitUntil');
    if (epicLimitUntil > Date.now()) {
      await log('[epic] not claiming: Epic said this account can\'t take more free games for now');
      return;
    }
  }

  const filtered = list.filter((i) => i.status === 'available' && !state.claimed[i.key] && !state.ignored[i.key] && skipReason(i, settings)).length;
  if (filtered) await log(`[${store}] ${filtered} skipped by your price and rating filters`);
  const unpriced = list.filter((i) => i.status === 'available' && !state.claimed[i.key] && !state.ignored[i.key] && waitsForPrice(i, settings)).length;
  if (unpriced) await log(`[${store}] ${unpriced} left for a later check: their normal price isn't known yet`);

  // Prime games that wait for a linked store account: "Check now" looks again whether it's linked.
  if (store === 'prime' && ctx.force) await forgetLinkNeeded();
  const elsewhere = (i) => store === 'prime' && !settings.primeDestinations?.[i.destination || 'aga'];
  const notChosen = list.filter((i) => i.status === 'available' && !state.claimed[i.key] && !state.ignored[i.key] && elsewhere(i));
  if (notChosen.length) {
    const names = [...new Set(notChosen.map((i) => PRIME_DESTINATIONS[i.destination || 'aga']))].join(', ');
    await log(`[prime] ${notChosen.length} not claimed: they go to ${names}, which you haven't switched on under Prime Gaming in the settings`);
  }

  // itch.io lists more than one check claims: games that failed before go last, or they could take every turn.
  const failed = (i) => (store === 'itch' && state.attempts[i.key] ? 1 : 0);
  const wanted = (i, s) =>
    claimsItself(store, s.settings) && s.settings.stores[store] && !s.claimed[i.key] && !s.ignored[i.key] &&
    canTryAgain(s.attempts[i.key]) && !skipReason(i, s.settings) && !waitsForPrice(i, s.settings);
  const queue = [...list].sort((a, b) => failed(a) - failed(b));
  const waiting = new Set(); // Epic games with a question for the user: at the end of the queue a second time
  for (const [n, item] of queue.entries()) {
    const fresh = await getAll();
    if (item.status !== 'available' || !wanted(item, fresh)) continue;
    if (item.regionLocked) {
      // Looked up again on every check, so it isn't an attempt; "Try anyway" still opens the page.
      await log(`[${store}] skipped "${item.title}": not sold in your region`);
      continue;
    }
    if (store === 'itch' && ctx.itchTabs >= ITCH_MAX_PER_CHECK) {
      await log(`[itch] ${ITCH_MAX_PER_CHECK} games tried in this check; the rest wait for the next one`);
      break;
    }
    if (store === 'prime' && !fresh.settings.primeDestinations?.[item.destination || 'aga']) continue;

    if (store === 'epic' && settings.epicPace) {
      const [min, max] = EPIC_PAUSE_MS;
      const pause = ctx.lastEpicClaimAt ? min + Math.floor(Math.random() * (max - min)) : 0;
      const { epicOrders } = await local.get('epicOrders');
      const wait = Math.max(pause, orderWait(epicOrders)); // orders of an earlier check count too
      if (wait > pause) await log('[epic] waiting a little longer: 3 games were ordered in the last 5 minutes');
      if (wait) {
        await setRunning(t('waitBeforeClaim', Math.round(wait / 1000), 'Epic'), { waitUntil: Date.now() + wait, waitStore: 'epic' });
        await sleepAwake(wait);
      }
    }
    if (store === 'fab' && ctx.lastFabClaimAt) {
      const [min, max] = FAB_PAUSE_MS;
      const wait = min + Math.floor(Math.random() * (max - min));
      await setRunning(t('waitBeforeClaim', Math.round(wait / 1000), 'Fab'), { waitUntil: Date.now() + wait, waitStore: 'fab' });
      await sleepAwake(wait);
    }
    if (store === 'itch' && ctx.lastItchClaimAt) {
      const [min, max] = ITCH_PAUSE_MS;
      const wait = min + Math.floor(Math.random() * (max - min));
      await setRunning(t('waitBeforeClaim', Math.round(wait / 1000), 'itch.io'), { waitUntil: Date.now() + wait, waitStore: 'itch' });
      await sleepAwake(wait);
    }
    if (store === 'stove' && ctx.lastStoveClaimAt) {
      const [min, max] = STOVE_PAUSE_MS;
      const wait = min + Math.floor(Math.random() * (max - min));
      await setRunning(t('waitBeforeClaim', Math.round(wait / 1000), 'STOVE'), { waitUntil: Date.now() + wait, waitStore: 'stove' });
      await sleepAwake(wait);
    }
    // The pauses above can take minutes: you may have ignored the game or switched claiming off meanwhile.
    if (!wanted(item, await getAll())) continue;
    // An age check can wait for minutes: Epic's other games go first.
    const now = await getAll();
    const askLater = store === 'epic' && !waiting.has(item.key) &&
      queue.slice(n + 1).some((i) => i.status === 'available' && !i.regionLocked && !waiting.has(i.key) && wanted(i, now));
    const r = await claimItem(item, { askLater });
    if (r.askLater) {
      waiting.add(item.key);
      queue.push(item);
    }
    if (store === 'stove') ctx.lastStoveClaimAt = r.status === 'claimed' ? Date.now() : 0;
    if (store === 'itch') {
      ctx.itchTabs++;
      ctx.lastItchClaimAt = r.status === 'claimed' ? Date.now() : 0;
    }
    if (store === 'epic') ctx.lastEpicClaimAt = Date.now();
    // Only after a real checkout: owned assets are just a page visit.
    if (store === 'fab' && r.status === 'claimed') ctx.lastFabClaimAt = Date.now();
    if (r.status === 'claimed') ctx.claimed.push(item);
    if (store === 'prime' && r.status === 'linkRequired') await markLinkNeeded(item, list, r.message);
    if (store === 'prime' && r.status === 'claimed') await forgetLinkNeeded(item.destination);
    if (r.status === 'notLoggedIn' || r.status === 'limited') break;
    if (r.blocked) {
      await log(`[${store}] stopping for now: a security check is in the way. The other stores go on`);
      break;
    }
  }
}

/**
 * Steam's sign-in for the store lapses after a day without a visit. The library then can't be
 * read and owned games look unclaimed, although opening any page renews it (seen live, January
 * 2027). So with games to claim and no library, one of their pages is opened, and it is read again.
 */
async function markSteamOwned(items) {
  if (!items.some((i) => i.status === 'available') || (await steamOwnedApps())) return;
  const { steamRenewedAt = 0 } = await local.get('steamRenewedAt');
  if (Date.now() - steamRenewedAt < STEAM_RENEW_MS) return; // signed out, then
  await patch({ steamRenewedAt: Date.now() });
  const r = await runTask({ store: 'steam', mode: 'open', url: items.find((i) => i.status === 'available').url }, { timeout: 45_000 });
  const owned = r.status === 'ok' ? await steamOwnedApps() : null;
  if (!owned) return;
  await log('[steam] the sign-in had lapsed; opening a page renewed it');
  for (const i of items) if (i.status === 'available' && owned.has(Number(i.appid))) i.status = 'owned';
}

const SEEN_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

function normalizeScanned(store, list) {
  return (list || [])
    .filter((i) => i && i.title && i.url)
    .map((i) => ({
      key: `${store}:${i.id || slugify(i.title)}`,
      store,
      id: i.id || slugify(i.title),
      title: i.title,
      url: i.url,
      image: i.image || '',
      description: i.description || '',
      endDate: i.endDate || null,
      status: i.claimed ? 'owned' : i.status || 'available',
      note: i.note || '',
      mode: i.mode,
      destination: i.destination,
      productId: i.productId,
      worth: i.worth,
      rating: i.rating,
      adult: i.adult,
      scanned: true,
    }));
}

const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

function dedupe(items) {
  const seen = new Map();
  for (const i of items) if (!seen.has(i.key)) seen.set(i.key, i);
  return [...seen.values()];
}

async function markLoggedOut(store, why = '') {
  // `why`: the page script's own reason (which signal said "logged out"), for the log.
  const detail = why && !/^not (logged|signed) in( to [\w .]+)?$/i.test(why) ? `: ${why}` : '';
  await updateStoreStatus(store, 'notLoggedIn', `Not logged in${detail}`);
  await log(`[${store}] not logged in${detail}`, 'error');
  notify(
    `fgc-login-${store}`,
    t('logInTo', storeName(store)),
    [t('logInText', storeName(store)), STORES[store].loginHint && t(STORES[store].loginHint)].filter(Boolean).join(' ')
  );
}

async function addCode(entry) {
  const { codes = [] } = await local.get('codes');
  if (codes.some((c) => c.code === entry.code)) return;
  codes.unshift({ ...entry, at: Date.now(), redeemed: false });
  await patch({ codes: codes.slice(0, 200) });
}

/** `askLater`: an Epic game that has a question for the user isn't waited for; the result then has `askLater` too. */
async function claimItem(item, { askLater = false } = {}) {
  await setRunning(t('claimingGame', item.title));
  await log(`[${item.store}] claiming "${item.title}"`);
  // The page script never sees the settings; Epic, Fab and STOVE only get the one choice they act on
  // (and Epic's whether to ask the user now).
  const { settings: now } = await getAll();
  const data = {
    epic: { rememberedAccount: now.epicRememberedAccount === true, askLater },
    fab: { acceptEula: now.fabAcceptEula === true, licence: now.fabLicence },
    stove: { acceptTerms: now.stoveAcceptTerms === true },
  }[item.store];
  const r = await runTask(
    { store: item.store, mode: 'claim', url: claimUrl(item), item, data },
    { timeout: item.store === 'epic' ? 240_000 : 150_000 }
  );
  const { claimed, attempts, settings } = await getAll();
  r.askLater = askLater && r.status === 'needsAttention' && !r.blocked; // a security check is no such question

  if (r.code) {
    const dest = PRIME_DESTINATIONS[item.destination] || ''; // '' = unknown
    await addCode({
      key: item.key,
      title: r.title || item.title,
      code: r.code,
      destination: item.destination || '',
      destinationName: dest,
      url: safeRedeemUrl(r.redeemUrl, item.destination),
    });
    await log(`[${item.store}] code for "${item.title}" saved (redeem on ${dest || 'another store'})`);
    if (item.destination === 'gog' && settings.primeRedeemGog && (await hasAccess('gog'))) {
      await redeemOnGog(r.code, r.title || item.title);
    } else if (settings.notifyClaimed) {
      notify(`fgc-code-${item.key}`, t('codeReady'), t('codeReadyText', item.title, dest || t('theStore')));
    }
  }

  // The store said it worked: check the library before calling it claimed.
  let check = 'skipped';
  if (r.status === 'claimed') {
    check = await verifyClaim(item);
    if (check === 'notOwned') {
      r.status = 'unconfirmed';
      r.message = "The store reported success, but the game isn't in your library. It will be tried again.";
    }
  }

  // Epic can say "no more free games" about an order that did go through: the library decides.
  if (r.status === 'limited' && (await verifyClaim(item)) === 'owned') {
    check = 'owned';
    r.status = 'claimed';
    r.message = '';
  }
  // More tries only make it worse; "Claim now" still works.
  if (r.status === 'limited') await patch({ epicLimitUntil: Date.now() + EPIC_LIMIT_MS });
  else if (['claimed', 'owned'].includes(r.status) && item.store === 'epic') await local.remove('epicLimitUntil');

  switch (r.status) {
    case 'claimed':
    case 'owned':
      claimed[item.key] = {
        key: item.key,
        store: item.store,
        title: r.title || item.title,
        url: item.url,
        image: item.image,
        how: r.status,
        note: r.message || '',
        at: Date.now(),
        // Its normal price in US dollars, for the total in the popup. Owned games were no gain of ours.
        ...(r.status === 'claimed' && item.worth ? { worth: item.worth } : {}),
        // true: seen in the library after the claim; false: couldn't check; absent: no check for this store.
        ...(check === 'owned' ? { verified: true } : check === 'unknown' ? { verified: false } : {}),
      };
      delete attempts[item.key];
      await log(
        `[${item.store}] ${r.status === 'claimed' ? 'claimed' : 'already in library'}: "${item.title}"` +
          (check === 'owned' ? ' (checked: in your library)' : check === 'unknown' ? " (couldn't double-check the library)" : '')
      );
      if (r.status === 'claimed' && item.store === 'gog' && settings.gogUnsubscribe) await gogUnsubscribe();
      break;
    case 'notLoggedIn':
      await markLoggedOut(item.store, r.message);
      break;
    case 'cancelled':
      // You closed the claim tab: your choice, not a failure, so no attempt is used up.
      await log(`[${item.store}] "${item.title}": you closed the tab (not counted as a failed attempt)`);
      break;
    case 'linkRequired':
      attempts[item.key] = { count: MAX_ATTEMPTS, at: Date.now(), status: 'linkRequired', message: r.message || 'Link your account' };
      notify(`fgc-link-${item.key}`, t('linkNeeded'), `${item.title}: ${storedText(r.message) || t('noteLinkAccount')}`);
      break;
    case 'unavailable':
    case 'external':
    case 'notFree':
      attempts[item.key] = { count: MAX_ATTEMPTS, at: Date.now(), status: r.status, message: r.message || '' };
      await log(`[${item.store}] "${item.title}": ${r.message || r.status}`);
      break;
    default: {
      const prev = attempts[item.key];
      const before = prev && Date.now() - prev.at > RETRY_AFTER_MS ? 0 : prev?.count || 0;
      // Nobody was asked yet: not a failed attempt, but the popup shows that it needs the user.
      attempts[item.key] = { count: r.askLater ? before : before + 1, at: Date.now(), status: r.status, message: r.message || '' };
      if (r.askLater) await log(`[${item.store}] "${item.title}" has a question only you can answer: asking after the other games`);
      else await log(`[${item.store}] failed "${item.title}": ${r.message || r.status}`, 'error');
    }
  }
  // Which sale it was about: a later sale of the same game (itch.io, STOVE) starts afresh (see processStore).
  if (item.saleId && attempts[item.key]) attempts[item.key].saleId = item.saleId;
  else if (item.endDate && attempts[item.key]) attempts[item.key].ends = item.endDate;
  await patch({ claimed, attempts });
  return r;
}

/**
 * After a claim the store called a success: is it in the library? 'owned', 'notOwned',
 * 'unknown' (couldn't tell: never undoes a claim) or 'skipped' (no check for this store).
 */
async function verifyClaim(item) {
  try {
    if (item.store === 'steam') return await verifySteam(item);
    if (item.store === 'gog' && item.key.startsWith('gog:giveaway:')) return await verifyGogGiveaway();
    if (['epic', 'itch', 'stove'].includes(item.store) && isStoreUrl(item.url, item.store)) {
      await setRunning(t('checkingLibrary', item.title));
      // The page can lag behind the order for a few seconds: look twice before saying no.
      for (const delay of [3000, 15000]) {
        await sleepAwake(delay);
        const v = await runTask({ store: item.store, mode: 'verify', url: claimUrl(item), item }, { timeout: 60_000 });
        if (v.status === 'owned') return 'owned';
        if (v.status !== 'notOwned') return 'unknown';
      }
      return 'notOwned';
    }
  } catch {
    return 'unknown';
  }
  return 'skipped';
}

function claimOne(key) {
  return withBusy(async () => {
    const { games, attempts } = await getAll();
    const item = Object.values(games).flat().find((i) => i.key === key);
    if (!item || STORES[item.store]?.notifyOnly || !(await hasAccess(item.store))) return;
    delete attempts[key];
    await patch({ attempts });
    const r = await claimItem(item);
    if (r.status === 'claimed') notify('fgc-claimed', tn('claimedGames', 1), `${item.title} (${storeShort(item.store)})`);
  });
}

/* ----------------------------------------------------------- GOG extras */

async function redeemOnGog(code, title) {
  await setRunning(t('redeemingCode', title));
  const r = await runTask(
    { store: 'gog', mode: 'redeem', url: 'https://www.gog.com/en/redeem', data: { code, title } },
    { timeout: 90_000 }
  );
  const { codes = [] } = await local.get('codes');
  const entry = codes.find((c) => c.code === code);
  if (r.status === 'claimed' || r.status === 'owned') {
    if (entry) entry.redeemed = true;
    await log(`[gog] redeemed the code for "${title}"`);
  } else {
    await log(`[gog] could not redeem the code for "${title}": ${r.message || r.status}`, 'error');
    notify(`fgc-code-${code}`, t('codeReady'), t('codeReadyText', title, 'GOG'));
  }
  await patch({ codes });
}

function redeemCode(code) {
  return withBusy(async () => {
    const { codes = [] } = await local.get('codes');
    const entry = codes.find((c) => c.code === code);
    if (entry?.destination === 'gog' && (await hasAccess('gog'))) await redeemOnGog(code, entry.title);
  });
}

const HOUR_MS = 60 * 60 * 1000;
/** IndieGala's free daily wheel (its own switch, on with the store). A spin isn't a game: it's never in the claim history. */
async function spinWheel(settings) {
  const { wheel, storeStatus } = await local.get(['wheel', 'storeStatus']);
  if (wheel?.nextAt > Date.now() || storeStatus?.indiegala?.status === 'notLoggedIn') return;
  // Saved before the spin, so a browser that closes halfway doesn't lead to a second one.
  const next = (hours, status) => patch({ wheel: { at: Date.now(), nextAt: Date.now() + hours * HOUR_MS, status } });
  await next(6, 'started');
  await setRunning(t('checkingStore', storeName('indiegala')));
  // Not the home page: its newsletter form has a captcha that could look like a security check.
  const r = await runTask({ store: 'indiegala', mode: 'wheel', url: 'https://www.indiegala.com/showcase' }, { timeout: 90_000 });
  if (r.status === 'notLoggedIn') {
    // Not taken as the store's login state: a slow page looks the same, and freebies check it themselves.
    await next(1, r.status);
    await log("[indiegala] wheel: the page didn't show you as logged in", 'error');
    return;
  }
  if (r.status === 'claimed') {
    await next(20, r.status);
    await log(`[indiegala] wheel spun: ${r.prize || 'prize unknown'}`, 'success');
    if (settings.notifyClaimed) notify('fgc-wheel', t('wheelSpun'), r.prize || '');
  } else if (r.status === 'owned') {
    await next(6, r.status); // already spun today; when the day starts isn't known
    await log('[indiegala] the wheel was already spun today');
  } else {
    await next(24, r.status);
    await log(`[indiegala] wheel: ${r.message || r.status}`, 'error');
  }
}

async function gogUnsubscribe() {
  const r = await runTask(
    { store: 'gog', mode: 'unsubscribe', url: 'https://www.gog.com/en/account/settings/subscriptions' },
    { timeout: 60_000 }
  );
  await log(
    r.status === 'ok'
      ? '[gog] turned off GOG marketing emails'
      : `[gog] couldn't turn off marketing emails: ${r.message || r.status}`
  );
}

/* ---------------------------------------------------- badge & notices */

async function updateBadge() {
  try {
    const { settings, games, claimed, attempts, storeStatus, ignored, codes } = await getAll();
    const enabled = STORE_ORDER.filter((s) => settings.stores[s]);
    let needsUser = false;
    for (const s of enabled) {
      // Site access is checked live: a stored 'noAccess' stays until the next run,
      // even after the user clicked Allow.
      if (!(await hasAccess(s)) || storeStatus[s]?.status === 'notLoggedIn') needsUser = true;
    }
    const waiting = enabled
      .filter((s) => !STORES[s].notifyOnly)
      .flatMap((s) => games[s] || [])
      .filter((i) => i.status === 'available' && !i.regionLocked && !skipReason(i, settings) && !claimed[i.key] && !ignored[i.key] && canTryAgain(attempts[i.key]))
      // Same rule as the claim loop: Prime offers for a destination that's switched off are never claimed.
      .filter((i) => i.store !== 'prime' || settings.primeDestinations[i.destination || 'aga'])
      .length;
    const openCodes = codes.filter((c) => !c.redeemed).length;

    let text = '';
    let color = '#3ddc84';
    if (needsUser) {
      text = '!';
      color = '#f5a524';
    } else if (waiting) {
      text = String(waiting);
      color = '#5aa9ff';
    } else if (openCodes) {
      text = String(openCodes);
      color = '#f5a524';
    }
    await api.action.setBadgeText({ text });
    await api.action.setBadgeBackgroundColor({ color });
  } catch {}
}

/** Shows a system notification. Returns '' when shown, else the browser's error. */
async function notify(id, title, message) {
  try {
    await api.notifications.clear(id); // a notification with the same id would be updated silently, not shown again
    await api.notifications.create(id, {
      type: 'basic',
      iconUrl: api.runtime.getURL('icons/icon-128.png'),
      title,
      message,
    });
    return '';
  } catch (e) {
    const error = String(e?.message || e);
    await log(`Notification not shown: ${error}`, 'error');
    return error;
  }
}

/** Opens a page in a tab, also when no browser window is open. */
async function openTab(url) {
  try {
    await api.tabs.create({ url });
  } catch {
    await api.windows?.create({ url });
  }
}

/** Opens the popup at one of its tabs. Chrome only does that in a window that is in front, and a
 *  notification is usually clicked while it isn't: the window comes to the front first. Where the
 *  popup still can't open, its page gets a small window of its own. */
async function showPopup(tab = 'games') {
  // Read and removed by the popup, also by one that is already open.
  await session?.set({ popupTab: { tab, at: Date.now() } }).catch(() => {});
  const open = async (options) => {
    try {
      await api.action.openPopup(options);
      return true;
    } catch {
      return false;
    }
  };
  const win = await userWindow();
  if (win) {
    if (!win.focused) {
      await api.windows.update(win.id, win.state === 'minimized' ? { focused: true, state: 'normal' } : { focused: true }).catch(() => {});
    }
    // The window needs a moment to get there.
    for (let i = 0; i < 5; i++) {
      if (await open({ windowId: win.id })) return;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  const page = api.runtime.getURL('popup/popup.html?page');
  const shown = (await api.runtime.getContexts?.({ contextTypes: ['TAB'] }).catch(() => null))?.find((c) => c.documentUrl === page);
  if (shown) {
    await focusTab(shown.tabId);
    return;
  }
  try {
    await api.windows.create({ url: page, type: 'popup', width: 420, height: 660, focused: true });
  } catch {
    await openTab(page); // no windows on Android
  }
}

/** Each notification leads to what it's about: the login page, the waiting tab, the game's page or the popup. */
async function openNotification(id) {
  if (id === 'fgc-test') return;
  if (id.startsWith('fgc-login-')) {
    const store = id.slice('fgc-login-'.length);
    if (Object.hasOwn(STORES, store)) await openTab(STORES[store].loginUrl);
  } else if (id.startsWith('fgc-attn-')) {
    await focusTab(Number(id.slice('fgc-attn-'.length)));
  } else if (id.startsWith('fgc-link-')) {
    const { games } = await getAll();
    const key = id.slice('fgc-link-'.length);
    const url = safeLink(Object.values(games).flat().find((g) => g.key === key)?.url);
    await (url ? openTab(url) : showPopup());
  } else {
    await showPopup(['fgc-claimed', 'fgc-wheel'].includes(id) ? 'history' : 'games'); // the rest: new or ending games, codes, "claim automatically?"
  }
}

api.notifications?.onClicked.addListener(async (id) => {
  try {
    await openNotification(id);
  } catch {} // the tab is gone, for example
  api.notifications.clear(id);
});

/* ---------------------------------------------------------- worker boot */
// A restarted worker has lost any run in progress: clean up after it.
const booted = (async () => {
  await patch({ running: null });
  if (session) {
    const all = await session.get(null);
    for (const key of Object.keys(all)) {
      if (!key.startsWith('task:')) continue;
      try {
        await api.tabs.remove(Number(key.slice(5)));
      } catch {}
      await session.remove(key);
    }
  }
  updateBadge();
})().catch(() => {});
