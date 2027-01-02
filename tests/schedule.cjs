// Daily and weekly checks: when they're due, and which ones were missed. Local time.
const assert = require('node:assert/strict');

(async () => {
  const { plannedTime, missedCheck, unlockTime, orderWait, recentOrders, endingSoon } = await import('../src/background/schedule.js');
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime(); // December 2026: the 24th is a Thursday
  const weekly = { interval: 'weekly', weeklyDay: 4, dailyHour: 18 };
  const daily = { interval: 'daily', dailyHour: 18 };

  assert.equal(plannedTime(weekly, { now: at(22, 12) }), at(24, 18));
  assert.equal(plannedTime(weekly, { now: at(24, 12) }), at(24, 18), 'later today');
  assert.equal(plannedTime(weekly, { now: at(24, 19) }), at(31, 18), 'already past: next week');
  assert.equal(plannedTime(weekly, { now: at(25, 9), past: true }), at(24, 18));
  assert.equal(plannedTime(daily, { now: at(24, 19) }), at(25, 18));
  assert.equal(plannedTime(daily, { now: at(24, 9), past: true }), at(23, 18));
  assert.equal(plannedTime({ ...weekly, weeklyDay: 0, dailyHour: 0 }, { now: at(26, 12) }), at(27, 0), 'midnight on Sunday');

  // Checked by hand on Tuesday, closed on Thursday evening, opened on Friday.
  assert.equal(missedCheck(weekly, at(22, 10), at(25, 9)), true);
  // Opened two minutes after it was due; last week's check began on time.
  assert.equal(missedCheck(weekly, at(17, 18), at(24, 18, 2)), true);
  assert.equal(missedCheck(weekly, at(24, 18), at(25, 9)), false, 'it ran');
  assert.equal(missedCheck(weekly, at(22, 10), at(24, 9)), false, 'not due yet');
  assert.equal(missedCheck(daily, at(23, 10), at(24, 9)), true);
  assert.equal(missedCheck({ interval: '6h' }, at(24, 1), at(24, 9)), true);
  assert.equal(missedCheck({ interval: '6h' }, at(24, 5), at(24, 9)), false);
  assert.equal(missedCheck({ interval: 'manual' }, at(1, 1), at(24, 9)), false);
  assert.equal(missedCheck(weekly, undefined, at(24, 19)), false, 'a new install');

  // Epic orders: three in five minutes, the fourth waits for the first to get old enough.
  const sec = (n) => at(24, 18) + n * 1000;
  assert.equal(orderWait(undefined, sec(0)), 0, 'none yet');
  assert.equal(orderWait([sec(0), sec(60)], sec(90)), 0);
  assert.equal(orderWait([sec(0), sec(60), sec(120)], sec(180)), 120_000);
  assert.equal(orderWait([sec(120), sec(0), sec(60)], sec(180)), 120_000, 'in any order');
  assert.equal(orderWait([sec(0), sec(60), sec(120)], sec(300)), 0, 'the first is five minutes old');
  assert.equal(orderWait([sec(0), sec(10), sec(20), sec(30)], sec(40)), 270_000, 'more than three already: the third from the end counts');
  assert.equal(orderWait([sec(900), sec(960), sec(990)], sec(0)), 0, 'the clock was set back');
  assert.deepEqual(recentOrders([sec(0), sec(200), sec(900)], sec(301)), [sec(200)]);

  // Announced Epic games: a check 2 to 10 minutes after the earliest start.
  const min = 60_000;
  const game = (from, to, extra) => ({ status: 'upcoming', startDate: new Date(from).toISOString(), endDate: new Date(to).toISOString(), ...extra });
  const soon = game(at(25, 16), at(26, 16));
  const later = game(at(26, 16), at(27, 16));
  const noon = { now: at(25, 12) };
  assert.equal(unlockTime([later, soon], { ...noon, random: () => 0 }), at(25, 16, 2), 'the earliest one');
  assert.ok(unlockTime([soon], { ...noon, random: () => 0.9999 }) <= at(25, 16, 10));
  assert.equal(unlockTime([], noon), 0);
  assert.equal(unlockTime([{ ...soon, status: 'available' }], noon), 0, 'already free');
  assert.equal(unlockTime([{ ...soon, regionLocked: true }], noon), 0);
  assert.equal(unlockTime([{ status: 'upcoming' }, { status: 'upcoming', startDate: 'soon' }], { ...noon, missed: true }), 0, 'no date');
  assert.equal(unlockTime([soon], { ...noon, planned: at(25, 16, 7) }), at(25, 16, 7), 'kept');
  assert.equal(unlockTime([later], { ...noon, planned: at(25, 16, 7), random: () => 0 }), at(26, 16, 2), 'moved with the list');
  // The store is late, or couldn't be read: looked for again, every hour, until the offer ends.
  assert.equal(unlockTime([soon], { now: at(25, 16, 5), random: () => 0 }), at(25, 16, 7));
  assert.equal(unlockTime([soon, later], { now: at(25, 16, 11) }), at(25, 17, 11));
  assert.equal(unlockTime([soon, later], { now: at(25, 16, 30), planned: at(25, 17, 11) }), at(25, 17, 11), 'kept, not pushed back');
  assert.equal(unlockTime([soon, later], { now: at(26, 15, 50), random: () => 0 }), at(26, 16, 2), 'the next game comes first');
  assert.equal(unlockTime([soon, later], { now: at(26, 16, 1), random: () => 0 }), at(26, 16, 3), 'the first one is over');
  // It started while the browser was closed.
  assert.equal(unlockTime([soon], { now: at(25, 20), missed: true, random: () => 0 }), at(25, 20) + 2 * min);
  assert.equal(unlockTime([soon], { now: at(25, 20), missed: true, planned: at(25, 20, 9) }), at(25, 20, 9), 'a postponed check is kept');
  assert.equal(unlockTime([soon], { now: at(26, 20), missed: true }), 0, 'over');

  // The reminder in a game's last free day: once per giveaway.
  const ends = (key, t) => ({ key, endDate: new Date(t).toISOString() });
  const list = [ends('a', at(25, 18)), ends('b', at(26, 13)), ends('c', at(25, 11)), { key: 'd' }, { key: 'e', endDate: 'soon' }];
  const first = endingSoon(list, { old: ends('old', at(25, 11)).endDate }, at(25, 12));
  assert.deepEqual(first.due.map((i) => i.key), ['a'], 'not the one with more than a day, over, or without a date');
  assert.deepEqual(Object.keys(first.reminded), ['a'], 'ended ones are forgotten');
  assert.deepEqual(endingSoon(list, first.reminded, at(25, 13, 1)).due.map((i) => i.key), ['b'], 'each only once');
  assert.deepEqual(endingSoon([ends('a', at(25, 20))], first.reminded, at(25, 13)).due.length, 1, 'a later end counts again');

  // The address of a claim tab: Fab in English, every other as it is.
  const { claimUrl, EPIC_TEST_LANG } = await import('../src/shared/constants.js');
  assert.equal(claimUrl({ store: 'fab', url: 'https://www.fab.com/listings/x' }), 'https://www.fab.com/listings/x?lang=en');
  assert.equal(claimUrl({ store: 'epic', url: 'https://store.epicgames.com/en-US/p/x' }), 'https://store.epicgames.com/en-US/p/x');
  assert.equal(EPIC_TEST_LANG, '', 'set by test builds only');
  console.log('schedule: PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
