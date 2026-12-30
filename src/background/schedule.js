// When the daily and weekly checks are due (local time, so summer time is followed).
import { INTERVALS } from '../shared/constants.js';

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

/**
 * When to look for the next announced free game: shortly after the earliest start in
 * `items`, or 0 for never. `planned` is the time already set, kept while it still fits.
 * A start that has passed counts for a few minutes only (the store can be late), or with
 * `missed` (the browser was closed) until the game's offer ends.
 */
export function unlockTime(items, { planned = 0, missed = false, now = Date.now(), random = Math.random } = {}) {
  const [min, max] = UNLOCK_DELAY_MS;
  const starts = items
    .filter((i) => i.status === 'upcoming' && !i.regionLocked)
    .filter((i) => Date.parse(i.startDate) + max > now || (missed && Date.parse(i.startDate) <= now && Date.parse(i.endDate) > now))
    .map((i) => Date.parse(i.startDate));
  if (!starts.length) return 0;
  const first = Math.min(...starts);
  const from = Math.max(first, now);
  if (planned >= first + min && planned <= from + max) return planned;
  return from + min + Math.floor(random() * (max - min));
}
