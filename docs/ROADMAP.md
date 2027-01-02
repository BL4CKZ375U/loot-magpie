# Roadmap

The big picture. Each piece of work has its own [issue](https://github.com/BL4CKZ375U/loot-magpie/issues), with a milestone for the version it's planned for. Finished work moves to [CHANGELOG.md](../CHANGELOG.md).

## Next, in this order

1. 2.8.0 is out on GitHub and in review at Chrome and Firefox. What is still worth trying on the real stores: [the open points](TESTING.md#for-280).
2. 2.9.0: an Epic age check that doesn't hold up other games, and a choice of Fab's licence. Both are built and need a real claim.

## Owner steps (store publishing)

- [x] Chrome Web Store: resubmit 2.0.1 (2.0.0 was rejected for keyword lists in the description)
- [x] Chrome Web Store: 2.0.1 approved, [listing](https://chromewebstore.google.com/detail/loot-magpie/njelcdflchkcmcnmfboanfplhhlklcik) public
- [x] Firefox Add-ons: 2.7.0 approved, [listing](https://addons.mozilla.org/firefox/addon/loot-magpie/) public
- [x] Firefox Add-ons: create an account, submit 2.0.1 by hand ([PUBLISHING.md](PUBLISHING.md))
- [x] GitHub releases `v2.0.1` and `v2.1.0`
- [x] Save the store API keys as repo secrets, so releases from 2.1.0 on reach the stores automatically

## Extension

- [x] Check the library after a claim (2.1.0)
- [x] Steam: off by default, with a warning before it's switched on (2.1.0)
- [x] A weekly check, and making up for checks missed while the browser was closed (2.1.0)
- [x] Pause Epic for a day when it refuses more free games, after checking the library (2.1.0)
- [x] Epic: at most 3 orders in 5 minutes
- [x] Epic: a clear message when its checkout ends without an order. Still to be seen on a real one
- [x] Epic: "not logged in" only when it lasts, also after loading the page once more. Still to be seen on a real one
- [x] Fab: the EU's right-of-withdrawal question, and a checkout that closes without an order. Still to be seen on real ones
- [x] Clicking a notification opens the right place
- [x] "Only list, don't claim" for each store
- [x] Settings and diagnostics say whether it comes from a store or was loaded by hand
- [x] Chrome Web Store link on the website, in the README and in the "Rate" card (2.1.0)
- [x] The same for Firefox (`site/links.json`, `REVIEW_URLS`)
- [x] A store check in CI, four times a day: catch store site changes before users do
- [x] Translations: the store listing (2.1.0). The long texts need a native check and are pasted into the store dashboards by hand
- [x] Translations: the popup, the notifications and the security-check bar (2.1.0). They need a native check too
- [x] Epic: confirmations and region pages in its 16 languages. Still to confirm with an account that isn't in English
- [x] Epic: its own labels in every language, Arabic and Thai included ([research](research/epic-labels.md)). Still to confirm with an account in one of those languages
- [ ] Native speakers check the 12 translations: popup, store name and description, long store texts
- [x] Filters for all stores: a minimum normal price, a minimum rating, and skipping games rated 18+
- [ ] Idea from user requests: Firefox for Android ([research](research/user-requests.md))

- [x] 2.8.0: what the games were worth, a reminder in a game's last day, "nothing free" under the list, Epic's add-ons, the account Epic remembers, skipping by Steam tag, switching accounts
- [x] 2.8.0: a store that can't be reached is checked again soon; Steam rests for a day when it refuses; a game given away again is claimed again
- [ ] More languages, with someone to check them: Ukrainian, Traditional Chinese, Vietnamese and Czech are in, unchecked ([#154](https://github.com/BL4CKZ375U/loot-magpie/issues/154))
- [x] A guided tour for new users, in the popup (2.8.0) ([#163](https://github.com/BL4CKZ375U/loot-magpie/issues/163))

## Future features (not scheduled yet)

### New stores
- [x] Humble Bundle and Meta Quest & VR giveaways, listed under Other stores from GamerPower's feed (2.1.0). It has few of them; no better public list was found ([research](research/more-sources.md))
- [ ] Later: claiming on Humble Bundle. Its robots.txt forbids automated tools and there's no list of giveaways; list them from another source. If claiming is ever built: off by default, behind the red "Allow anyway" warning Steam has ([research](research/humble-bundle.md))
- [x] itch.io: list and claim paid games that are 100% off (2.1.0).
- [x] STOVE: list its limited-time free games (2.1.0)
- [x] STOVE: claim them at $0, with an option to agree to its order notes (2.1.0; [research](research/stove.md)). Confirmed live: 4 games claimed and in the library
- [ ] Later: claiming on Meta Quest. Meta's terms forbid automated access (accounts can be disabled) and there's no public list of offers; list them from another source. If claiming is ever built: off by default, behind the same warning ([research](research/meta-quest.md))

### Seen in a similar extension, missing here
From the competitor research in December 2026 (ideas only; their code is GPL and isn't copied).
- [x] IndieGala's daily Wheel of Fortune (2.1.0; on with the store since 2.8.0; [research](research/indiegala-wheel.md))
- [x] Researched and skipped: activating Steam keys automatically ([why](research/steam-keys.md)), and redeeming codes on Microsoft and Legacy Games ([why](research/prime-code-redeeming.md)). Copy and Open stay
- [x] A banner on the store page during a security check, and resuming the claim after Cloudflare reloads the page (2.1.0)
- [x] Skip Epic games not sold in your region before opening a claim tab (2.1.0)
- [x] Release safety: a test that updates from the last release with real saved data
- [x] Release safety: a staged Chrome rollout (10% first) with rollback steps ([PUBLISHING.md](PUBLISHING.md))
- [x] GitHub automation: an alert issue when several problem reports name the same problem, and hiding scam "download this fix" comments
- [x] A gentle "rate us" prompt after several successful claims (2.1.0; in Edge off until `REVIEW_URLS` in `src/shared/constants.js` has its link)
- [ ] A way to run it on a server (Docker): researched, the prototype was never run; decide after a trial at home ([research](research/server-mode.md))
- [ ] Publishing on Edge Add-ons: 2.7.0 is in review since 2 January 2027, and the release step is ready ([research](research/edge-addons.md))
- [ ] Safari on Mac, iPhone and iPad: possible in part ([research](research/safari.md), [#162](https://github.com/BL4CKZ375U/loot-magpie/issues/162))

## Testing

`npm run live` tries a build on the real stores in a browser of its own.

- [x] The library check after an Epic claim, live (2.0.2-rc.1)
- [x] A Fab claim, live (December 2026)
- [x] An itch.io claim with its library check, live (2.1.0-rc.1)
- [x] STOVE claims with their library check, live (2.1.0-rc.7)
- [x] The **Allow all** setup on a fresh install (Chromium, all 7 stores, December 2026)
- [x] Steam, GOG, IndieGala, itch.io, Fab and Other stores in one signed-in check, live (2.1.0-rc.8)
- Epic can't be tested that way: its security check refuses the test browser. It's tested in an everyday browser instead
- [x] IndieGala's wheel: a spin by the extension itself (31 December 2026)
- [x] Prime Gaming with a Prime account: GOG codes, and Epic games with a linked account (31 December 2026)
- [ ] Fab's hCaptcha prompt, live

## Project

- [x] Move the GitHub Actions to versions that don't run on Node 20 (deprecated by GitHub)
- [x] Store extras: a 1400×560 marquee image (`docs/store/promo-marquee.png`)
