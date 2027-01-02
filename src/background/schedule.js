// When the daily and weekly checks are due (local time, so summer time is followed), how long
// an Epic order has to wait, and which games stop being free soon.
import { ENDING_SOON_MS, EPIC_MAX_ORDERS, EPIC_ORDERS_MS, INTERVALS } from '../shared/constants.js';

/** The next planned time of a daily or weekly check, or with `past` the one before it. */
export function plannedTime(settings, { past = false, now = Date.now() } = {}) {
  const weekly = settings.interval === 'weekly';
  const at = new Date(now);
  at.setHours(Number(settings.dailyHour) || 0, 0, 0, 0);
  if (at.getTime() <= now + 60_000) at.setDate(at.getDate() + 1);
  if (weekly) at.setDate(at.getDate() + ((settings.weeklyDay - at.getDay() + 7) % 7));
  if (past) at.setDate(at.getDate() - (weekly ? 7 : 1));
  return at.getTime();
}

/**
 * Was a check due while the browser was closed? `lastFull` is when the last check of all
 * stores began. Without one (a new install) nothing was missed.
 */
export function missedCheck(settings, lastFull, now = Date.now()) {
  const minutes = INTERVALS[settings.interval]?.minutes || 0;
  if (!minutes || !(lastFull > 0)) return false;
  if (settings.interval === 'daily' || settings.interval === 'weekly') return lastFull < plannedTime(settings, { past: true, now });
  return now - lastFull > minutes * 60_000;
}

// How long after an announced start to look: not everybody in the same second.
const UNLOCK_DELAY_MS = [2 * 60_000, 10 * 60_000];
// Epic couldn't be read, or gives the game late: look again this much later.
const UNLOCK_RETRY_MS = 60 * 60_000;

/**
 * When to look for the next announced free game, or 0 for never: shortly after its start.
 * A game that should have started and is still "upcoming" in our list is looked for every
 * hour until its offer ends, or shortly with `missed` (the browser was closed).
 * `planned` is the time already set, kept while it still fits.
 */
export function unlockTime(items, { planned = 0, missed = false, now = Date.now(), random = Math.random } = {}) {
  const [min, max] = UNLOCK_DELAY_MS;
  const times = [];
  for (const i of items) {
    if (i.status !== 'upcoming' || i.regionLocked) continue;
    const start = Date.parse(i.startDate);
    const fresh = start + max > now;
    if (!fresh && !(start <= now && Date.parse(i.endDate) > now)) continue; // over, or no date
    const retry = !fresh && !missed;
    const from = Math.max(start, now);
    const latest = from + (retry ? UNLOCK_RETRY_MS : max);
    if (planned >= start + min && planned <= latest) times.push(planned);
    else times.push(retry ? latest : from + min + Math.floor(random() * (max - min)));
  }
  return times.length ? Math.min(...times) : 0;
}

/**
 * The games to remind about: free for less than a day more, and not reminded about yet.
 * `reminded` holds the end that was announced per game, so a later giveaway counts again.
 * Returns the games, and `reminded` with them added and the ended ones left out.
 */
export function endingSoon(items, reminded = {}, now = Date.now()) {
  const keep = Object.fromEntries(Object.entries(reminded).filter(([, end]) => Date.parse(end) > now));
  const due = items.filter((i) => {
    const left = Date.parse(i.endDate) - now;
    return left > 0 && left <= ENDING_SOON_MS && keep[i.key] !== i.endDate;
  });
  for (const i of due) keep[i.key] = i.endDate;
  return { due, reminded: keep };
}

/** The Epic orders that still count towards the limit, oldest first. Times in the future (the clock was changed) don't. */
export const recentOrders = (orders, now = Date.now()) =>
  (Array.isArray(orders) ? orders : []).filter((at) => at <= now && now - at < EPIC_ORDERS_MS).sort((a, b) => a - b);

/** How long the next Epic order has to wait, in milliseconds, so that no more than EPIC_MAX_ORDERS fall within EPIC_ORDERS_MS. */
export function orderWait(orders, now = Date.now()) {
  const recent = recentOrders(orders, now);
  return recent.length < EPIC_MAX_ORDERS ? 0 : recent[recent.length - EPIC_MAX_ORDERS] + EPIC_ORDERS_MS - now;
}
