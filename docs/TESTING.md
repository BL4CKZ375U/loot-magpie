# Release testing

Automated tests cover everything that works without an account:
- mocked claim flows for every store
- security attack tests
- live discovery against the real stores
- live signed-out runs of every store script, in Chrome and Firefox

What they **can't** cover is claiming with a real logged-in account. Run this checklist once per release candidate, in a normal browser profile where you're logged in to the stores.

Takes about 20 minutes. Nothing here can spend money: an Epic checkout that isn't free is refused, and Steam only uses free-license forms.

## Setup
1. `npm run build`.
2. Load the build:
   - **Chrome:** load `dist/chrome` unpacked.
   - **Firefox:** load `dist/firefox/manifest.json` as a temporary add-on, then in `about:addons` → Loot Magpie → Permissions, allow the store sites.
3. Open the popup → **Settings**:
   - Turn on the stores you have accounts for, then click **Allow all** once and accept the browser's prompt.
   - Leave **Claim automatically** off for the first pass (the default).

## 1. Discovery (list only)
- [ ] Click **Check now**. The status line shows progress and ends with "Last check just now".
- [ ] **Free Games** lists the current Epic weekly game(s), plus anything free on the other enabled stores.
- [ ] Games you already own show **In library**, not **Waiting**.
- [ ] No store shows a "Log in" banner even though you're logged in. (If one does, that store's login detection is broken.)

## 2. Claims
For each store, click **Claim now** on one game:

| Store | Expected | Pass |
|---|---|---|
| Epic | A background tab opens, the game is added (check your Epic library), the popup shows **Claimed** | [ ] |
| Epic, already owned | **In library**, no checkout | [ ] |
| Steam (when a free-to-keep game exists) | Added to your Steam library | [ ] |
| GOG (when a giveaway runs) | Added. If the GOG email opt-out is on, check GOG settings → subscriptions | [ ] |
| IndieGala | Freebie appears in your IndieGala library | [ ] |
| Prime Gaming | Amazon Games game: shows **Collected** on Luna. GOG/Microsoft/Legacy game: a code appears under **Codes to redeem** | [ ] |
| Fab (experimental; sign in on fab.com first) | Asset appears in your Fab library | [ ] |

- [ ] Tabs close by themselves after each claim (except Prime account-linking, which stays open on purpose).
- [ ] A notification appears for claimed games.

## 3. Edge cases
- [ ] **Logged out:** log out of one store and click **Check now**. You should get a "Log in" banner and notification within about a minute, with no endless tab.
- [ ] **Captcha:** if Epic shows a security check, the tab comes to the front with a ⚠ title. Solve it and the claim finishes.
- [ ] **Schedule:** set "Once a day at…" to the next hour and leave the browser open. The check runs on time.
- [ ] **Restart:** restart the browser with "Also check when the browser starts" on. A check runs about a minute later.

## For 2.9.0

The first two decide whether it can be released (`npm run release-proof`): both stores' claiming code changed.

- [ ] **Epic:** claim a free game with an account that doesn't own it. The log ends with "checked: in your library".
- [ ] **Fab, Professional licence:** set **Licence to take** (Settings, under Fab) to Professional and claim an asset that is free under both. The activity log says which licence was taken; check that the order on Fab says the same.
- [ ] **Epic age check:** with two or more games to claim and one that asks for your age or PIN, the others are claimed first. Then its tab comes to the front, and the claim goes on after your answer. Any game with an age question will do.
- [ ] **Allow all:** in Settings, switch on a store that has no access yet, near the end of the list. The notice with the button stays in sight.

## For 2.8.0

Released on 2027-01-02. Ticked: seen on the real stores. The rest is still worth a look.

- [x] **Epic:** claim a free game with an account that doesn't own it. The log ends with "checked: in your library".
- [x] **Fab:** claim a free asset, signed in on fab.com itself. Best with Fab set to another language, and from the EU, where it asks about the 14-day right of withdrawal.
- [x] **New popup (rc.5):** all three tabs, a store off and on again, one claim; in light and in dark mode.
- [x] **Notification:** minimize the browser, click a "claimed" notification. The window comes back with the popup open at **Claimed**.
- [ ] **Several accounts:** switch the account in a store, click **I switched accounts** in Settings. Its games are claimed again and the history keeps the old ones.
- [ ] **Epic signs you out:** with **Use the account Epic remembers** on, a claim while signed out clicks the account and goes on. Epic may show a security check first.
- [ ] **Epic add-ons:** with the option on, an add-on at 100% off is listed with its own page, and claimed when you own its game.
- [ ] **Steam, a day after the last visit:** games you own show as owned, not as free.
- [ ] **Prime Gaming and IndieGala, switched on for the first time:** every destination and the wheel are ticked. If they were on before the update, nothing changed.
- [ ] **Guided tour:** on a fresh install the popup offers it. Go through it with a second store switched on: after the browser's question about access, the next popup goes on at the same step.
- [ ] **No internet:** disconnect, **Check now**, connect again. The popup says the store couldn't be reached, and checks it again after 15 minutes.

### Epic in another language

`node tools/build.mjs --epic-lang ar-AR` makes a test build in `dist-lang/` whose claim tabs open Epic in that language (any language Epic has, such as `th` or `zh-CN`). Load it by hand, claim one game and send the diagnostics. It says "test only" in its version, and its claims don't count as proof for a release.

## 4. Report
Open **Claimed → Activity log → Copy diagnostics** and paste it into the release issue together with the ticked checklist. The report has no cookies, account details or codes.
