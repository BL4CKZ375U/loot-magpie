# Safari

Researched on **2 January 2027** from Apple's, WebKit's and MDN's documentation. **Nothing was run in Safari**, so "works" below means documented or likely, not tested. Issue: [#162](https://github.com/BL4CKZ375U/loot-magpie/issues/162).

## In short

| Where | Extensions? | Loot Magpie |
|---|---|---|
| Windows | No. Safari 5.1.7 was the last version, years ago [1] | Not possible |
| Mac | Yes | Likely good while Safari is open. Fab is doubtful |
| iPhone, iPad | Yes, since iOS 15 | The list, and probably claims one at a time in a tab you're looking at. Assume no claiming by itself |

## What's different there

- **No notifications** for extensions at all [2]. The badge, the popup and the bar on the page would have to do. `attentionDone()` in `src/background.js` needs a guard.
- **No site access at install.** The user allows each site, once, for a day or always [3]. Epic and Steam need the same "Allow" step the other stores have.
- **The background part is unloaded** when nobody uses the extension [4]. Our runs take minutes and keep their state in memory, so a run must be able to go on after that.
- **Cookies:** extension requests can go without the store's cookies [5]. That touches two lookups, Steam's owned games and GOG's giveaway status, which could move into a store tab.
- **Fab:** its checkout is Epic's, in a frame on fab.com. Safari blocks such cookies, so the frame may be signed out [6].
- **iPhone and iPad** have no `windows`, and nothing found promises checks on time once Safari isn't on the screen.
- Ask for Safari 27: it fixed extensions breaking Cloudflare's check pages [7].

## Work

| Part | Size |
|---|---|
| A Safari target in `tools/build.mjs`, guards for what's missing | Small |
| Asking for site access, also for Epic and Steam | Small |
| Runs that go on after the background part was unloaded | Medium |
| A "claim the next one" flow and a touch layout for iPhone and iPad | Large |

## Building and publishing

- An extension ships inside an app. Apple's website can package a zip without a Mac [8], but developers report failures there. GitHub's Mac machines are free for public projects and could build it too.
- The App Store, TestFlight and signed Mac apps outside the store all need Apple's developer program: 99 US dollars a year.
- **An individual's legal name is shown as the seller, and aliases are refused** [9]. Only a registered organization shows another name.
- Apple doesn't list the countries one can enrol from: ask its support before paying.
- Review: rule 5.2.2 wants the use of another service to be allowed by its terms [10]. Steam's forbid automation, so Steam would better be left out or list-only.

## Order

1. Free of charge: the Safari target, and a Mac build in CI that shows what doesn't compile.
2. Try it on a real Mac: ten minutes with the popup closed, an Epic claim, Steam's owned games, Fab's checkout.
3. Only then decide about the membership and the name.

## Sources

1. https://support.apple.com/en-us/102665
2. https://github.com/mdn/browser-compat-data
3. https://developer.apple.com/documentation/safariservices/managing-safari-web-extension-permissions
4. https://developer.apple.com/documentation/safariservices/optimizing-your-web-extension-for-safari
5. https://bugs.webkit.org/show_bug.cgi?id=260676
6. https://webkit.org/tracking-prevention/
7. https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes
8. https://developer.apple.com/documentation/safariservices/packaging-and-distributing-safari-web-extensions-with-app-store-connect
9. https://developer.apple.com/help/account/membership/program-enrollment/
10. https://developer.apple.com/app-store/review/guidelines/
