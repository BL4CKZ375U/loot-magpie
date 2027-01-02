# Contributing

Thanks for helping. Three ways, from easiest to most involved:

## Report a problem

In the extension, open **Claimed → Activity log** and click **Report a problem**. It copies a report without game codes or account details, and opens the form to paste it into. Never post cookies, codes or account details.

## Fix a translation

The popup's 16 translations were machine-assisted and need native speakers. The texts are in [`src/_locales/<language>/messages.json`](src/_locales). Change only the `message` values, and keep placeholders such as `$1`. Not used to GitHub? Open an issue with the wrong text and a better one.

## Change the code

Every fix, addition or improvement has an issue. Labels say what it is (`bug`, `feature`, `enhancement` …), which store or part it's about, and what it waits for; the milestone is the version it's planned for. Maintainers open issues with `node tools/issue.mjs`, which explains itself. It writes to the `tracker` branch, and a workflow there makes the issues.

1. Read *Development* below for the setup and commands.
2. Keep the rules in [PRIVACY.md](PRIVACY.md): no telemetry, no new network destinations, no cookies on background requests, and never a checkout that costs money. New site access must be optional. The tests check much of this.
3. Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).
4. Name the issue in the commit message: "Fixes #12" closes it, "Part of #12" doesn't. `git config core.hooksPath .githooks` switches on a check for that.
5. Run `npm run check`, then open a pull request that says what you changed and how you tried it.

Ideas for features go in an issue first. [The open issues](https://github.com/BL4CKZ375U/loot-magpie/issues) are what's left to do, and the closed ones what was done. [docs/ROADMAP.md](docs/ROADMAP.md) has what's planned, and what was looked at and left out.

## Development

Node 22. `npm ci` installs the dev tools: ESLint, TypeScript (type checking only), web-ext and Playwright.

| Command | What it does |
|---|---|
| `npm run build` | Builds `dist/chrome`, `dist/firefox` and their zips |
| `npm run lint` | ESLint |
| `npm run typecheck` | Type-checks the JavaScript |
| `npm run lint:firefox` | Mozilla's add-on linter on the Firefox build |
| `npm test` | Runs every end-to-end scenario and the security checks in headless Chromium, after a build. No real store is contacted: every store site is mocked. It also installs the last released version, fills it with saved data, updates it to this build and checks nothing was lost. `npm test -- fab epic` runs only those |
| `npm run check` | All of the above, in order |
| `npm run canary` | Checks the live stores still answer the way the extension expects (Epic, Steam, GOG, IndieGala, other stores). Runs four times a day on GitHub as **Store check**; a failed run emails you |

The first time, Playwright needs its Chromium: `npx playwright install chromium`.
Scenarios run three at a time (`FGC_TEST_JOBS=1` for one at a time). A scenario that fails while others run gets one more run, alone, and the summary names it with the reason, so flakiness is never hidden. The log of each failed try is kept in `fgc-tests/failed` in the temp folder (or in `FGC_TEST_DIR`).
GitHub Actions runs the same checks on every push and pull request, with the browser tests split over four machines (`FGC_TEST_PART=1/4`), and again before a release.

## Project layout

```
src/
  background.js          scheduler, the check run, claims, messages, notifications, badge
  background/storage.js  settings and state in local storage, the activity log
  background/tabs.js     claim tabs: opening them, injecting the page scripts, waiting for results
  stores.js              finds free games for each store (one file per store in stores/)
  stores/http.js         the only way the background talks to a store: https, store hosts, no cookies by default
  shared/constants.js    stores, site access, intervals, default settings
  content/common.js      helpers for the page scripts (wait, click, captcha detection, handshake)
  content/*.js           one script per store, injected only into tabs the extension opened
  popup/                 the popup UI (tour.js: the guided tour for new users)
  types.d.ts             types for the type checker (not part of the built extension)
  icons/
tests/                   end-to-end scenarios against mocked stores, and the security checks
tools/build.mjs          writes the Chrome and Firefox manifests and zips
tools/make_icons.py      makes the icons from the logo in docs/brand/
docs/RESEARCH.md         what similar projects do, their open issues, and what was adopted here
CHANGELOG.md             changes and the full feature list per version
PRIVACY.md               what data stays where, and how that's enforced
```

## Versioning

Versions follow [Semantic Versioning](https://semver.org/): MAJOR for breaking changes, MINOR for new features, PATCH for fixes.
* **Release candidates** are numbered like `2.1.0-rc.1`, `2.1.0-rc.2`, … until one passes [docs/TESTING.md](docs/TESTING.md). It is then released as `2.1.0`. After a release: PATCH (`2.0.1`) for fixes, MINOR (`2.1.0`) for features, MAJOR for breaking changes.
* **The single source of truth** is `version` in `package.json`.
  * Browsers only accept numbers in a manifest's `version`, so the build writes the numeric part (`2.0.0`) there.
  * Chrome also gets the full name (`2.0.0-rc.4`), which shows on `chrome://extensions`.
    A build that isn't the version's own tagged commit adds its commit: `2.0.0 (1a2b3c4)`, or `2.0.0 (1a2b3c4, changed)` with uncommitted changes.
  * The popup's Settings tab and **Copy diagnostics** show the version too, and whether the extension was loaded by hand.
* **Every change is logged** in [CHANGELOG.md](CHANGELOG.md), under *Unreleased* first. Before a build is handed out, those notes move into a new version entry and `package.json` is bumped to match.
  * `npm run build` fails if the changelog has no entry for the current version.

## Website

https://bl4ckz375u.github.io/loot-magpie/: the landing page, [privacy policy](https://bl4ckz375u.github.io/loot-magpie/privacy/) and changelog, published by GitHub Pages from `site/` (`npm run site` builds it), and built again four times a day with a new list of free games (`tools/free-games.mjs`). See [docs/PUBLISHING.md](docs/PUBLISHING.md).

## Releasing

A tag push (`git tag v2.0.0 && git push origin v2.0.0`), or **Actions → Release → Run workflow** on GitHub, runs every check, creates the GitHub release with both zips, and submits the version to the Chrome Web Store and Firefox Add-ons (and to Edge Add-ons, once its keys are saved). Setup and details: [docs/PUBLISHING.md](docs/PUBLISHING.md). Store texts and images: [docs/STORE-LISTING.md](docs/STORE-LISTING.md), [docs/store/](docs/store/).
