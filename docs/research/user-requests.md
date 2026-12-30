# What users of similar tools ask for

Checked on 24 December 2026: the issues of three open-source claimers ([spin311](https://github.com/spin311/epic-free-games-claim/issues), [vogler](https://github.com/vogler/free-games-claimer/issues), [claabs](https://github.com/claabs/epicgames-freegames-node/issues)), browser store reviews and Hacker News. Ideas only: no code was read for copying. **Reddit refuses automated readers, so nothing here comes from it.**

| Request | Here |
|---|---|
| Skip games not sold in my region (about 15 reports) | Already there |
| "Claimed", but not in the library (5) | Already there: the library is checked after Epic, Steam, GOG and itch.io claims |
| More stores, filters, an ignore list, a history | Already there |
| Carry on after signing in (7) | "I've logged in, continue". Noticing it alone would mean watching your own tabs, which we don't do |
| Check once a week | **Built in 2.1.0** |
| STOVE, Ubisoft | **Listed**: STOVE in 2.1.0; Ubisoft through GamerPower |
| Stop when Epic refuses more free games | **Built in 2.1.0** |
| Ratings and mature filters for other stores | **Built after 2.3.0**: Epic, GOG and Fab; itch.io has ratings only. Epic and GOG are asked once more per check, only while a filter needs it |
| Skip games below a normal price | **Built after 2.3.0**, in US dollars. Epic's weekly list gives a price of 0, so its sale list is used. Prime Gaming and IndieGala give no price |
| Firefox for Android | Open: needs a phone to test |
| Solving captchas, signing in, several accounts | Won't do |
| Telegram, email or Slack messages | Won't do: it would send your data out |

## Failures reported there, checked here
- A timer that fires seconds early and skips a check: ours only skips a check within 10 minutes of the last one, and the shortest schedule is an hour.
- An owned game that stops the rest of the queue: ours goes on with the next one.
- "Claimed" while the checkout was still loading: ours is checked against the library.
- Regional Luna sites (.pl, .co.uk): covered.
