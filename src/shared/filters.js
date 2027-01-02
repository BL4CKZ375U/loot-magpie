// The filters in Settings that work for several stores: normal price, rating and age rating.
// Checked when a game is shown or claimed, not saved with it, so a changed setting counts at once.
// Steam's own filters are in src/stores/steam.js. Tested by tests/filters.cjs.

import { STEAM_TAGS } from './constants.js';

/** Fewer ratings than this say too little to skip a game for them. */
const MIN_RATINGS = 5;

/** A normal price in US dollars, or undefined when it isn't known (stores write 0 then too). */
export const worthOf = (price) => (Number.isFinite(price) && price > 0 ? price : undefined);

/** An average rating as a percentage, or undefined when nobody, or hardly anybody, rated it. */
export const ratingOf = (average, best, count = MIN_RATINGS) =>
  Number.isFinite(average) && average > 0 && count >= MIN_RATINGS ? Math.min(100, Math.round((average / best) * 100)) : undefined;

// The boards whose 18 means adults only. Others are stricter about the same games, and ESRB's
// "Mature" is 17.
const BOARDS = /^(pegi|usk|esrb|gog)(Rating)?$/i;
/** @param {{ board: string, age: any }[]} ratings */
export const isAdult = (ratings) => ratings.some((r) => BOARDS.test(r.board) && Number(r.age) >= 18);

/**
 * itch.io tells a game's normal price only on its sale's page, and a check reads a few of those.
 * With a minimum price set, a game whose page is still to be read waits for a later check.
 * @param {any} item @param {any} settings
 */
export const waitsForPrice = (item, settings) => settings.minPrice > 0 && item.store === 'itch' && !item.worth && !item.priceRead;

/**
 * Why the filters skip this game: a message's name and its values, or null. What isn't known
 * about a game never skips it. A value can itself be a message: { message: name }.
 * @param {any} item @param {any} settings @returns {[string, ...any[]] | null}
 */
export function skipReason(item, settings) {
  if (settings.minPrice && item.worth && item.worth < settings.minPrice) return ['skipPrice', `$${item.worth.toFixed(2)}`];
  if (settings.minRating && item.rating && item.rating < settings.minRating) return ['skipRating', item.rating];
  if (settings.skipAdult && item.adult === true) return ['skipAdultRated'];
  const tag = item.store === 'steam' && item.tagIds?.find((id) => settings.steamSkipTags?.[id]);
  if (tag) return ['skipTag', { message: STEAM_TAGS[tag] }];
  return null;
}
