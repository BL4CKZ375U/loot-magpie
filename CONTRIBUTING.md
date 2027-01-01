# Contributing

Thanks for helping. Three ways, from easiest to most involved:

## Report a problem

In the extension, open **Claimed → Activity log** and click **Report a problem**. It copies a report without game codes or account details, and opens the form to paste it into. Never post cookies, codes or account details.

## Fix a translation

The popup's 12 translations were machine-assisted and need native speakers. The texts are in [`src/_locales/<language>/messages.json`](src/_locales). Change only the `message` values, and keep placeholders such as `$1`. Not used to GitHub? Open an issue with the wrong text and a better one.

## Change the code

Every fix, addition or improvement has an issue. Labels say what it is (`bug`, `feature`, `enhancement` …), which store or part it's about, and what it waits for; the milestone is the version it's planned for. Maintainers open issues with `node tools/issue.mjs`, which explains itself. It writes to the `tracker` branch, and a workflow there makes the issues.

1. Read the *Development* section of the [README](README.md) for the setup and commands.
2. Keep the rules in [PRIVACY.md](PRIVACY.md): no telemetry, no new network destinations, no cookies on background requests, and never a checkout that costs money. New site access must be optional. The tests check much of this.
3. Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).
4. Name the issue in the commit message: "Fixes #12" closes it, "Part of #12" doesn't. `git config core.hooksPath .githooks` switches on a check for that.
5. Run `npm run check`, then open a pull request that says what you changed and how you tried it.

Ideas for features go in an issue first. [The open issues](https://github.com/BL4CKZ375U/loot-magpie/issues) are what's left to do, and the closed ones what was done. [docs/ROADMAP.md](docs/ROADMAP.md) has what's planned, and what was looked at and left out.
