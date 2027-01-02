// The website's list of free games: what gets on it, and what stays when a store can't be read.
const assert = require('node:assert/strict');

(async () => {
  const { entries, leftOver } = await import('../tools/free-games.mjs');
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

  const old = { at: '2027-01-01T12:00:00Z', games: [{ key: 'a', until: '2027-01-02T11:00:00Z' }, { key: 'b', until: '2027-01-03T11:00:00Z' }, { key: 'c', until: null }] };
  assert.deepEqual(leftOver(old, now).map((g) => g.key), ['b', 'c'], 'a store that cannot be read keeps what has not ended');
  assert.deepEqual(leftOver({ ...old, at: '2026-12-20T12:00:00Z' }, now).map((g) => g.key), ['b'], 'without an end date, not for long');
  assert.deepEqual(leftOver(undefined, now), []);
  console.log('free-games: PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
