# Release notes

Every merged pull request is a release: the version in `package.json` goes up by one minor step and gets an entry here,
newest first. The app shows these notes on its Release notes page (Home → version link).

## 0.49.0 — Backups that make themselves

_2026-12-25 · PR #51_

- With a backup folder linked, Studyfox now backs up by itself while it is open: shortly after you open it, every 15 minutes while the tab is visible, after a study session and when you leave the tab. It writes at most one backup per interval you choose (daily by default) and only when something changed, so an unchanged library never gets a new file.
- Settings → Backup folder has “Back up automatically” and “At most once every” (hour, day or week). Switching it off is remembered, even after Delete all data.
- It never asks the browser for permission and never backs up an empty library. If the folder needs permission again, backups pause and the Reconnect banner appears; if a backup fails, the banner says why and offers Try again, and Studyfox retries after 1, 5 and 30 minutes before it stops.
- Backups read your images one at a time instead of all at once, so a large library no longer needs a large amount of memory while it is backed up.
- Nothing runs while the app is closed: a browser cannot do that.

## 0.48.0 — Your images in the backup folder

_2026-12-25 · PR #49_

- Backing up to your linked folder now also saves your images, once each, in a media folder next to the backups (with `data/` linked, that is `data/media/`). Later backups write only the images that are new, and each image file is read back and checked.
- Restoring with “Replace all data” brings the images back from that folder, checking every file against its name; Settings → Import has “Load images from backup folder” for any that are still missing.
- Anything that cannot be saved or loaded is named instead of skipped: images this browser has no good copy of, images the folder does not have, and files whose contents do not match their name.
- The backup folder button no longer embeds images in the backup file; “Include images” now applies to Export backup only.

## 0.47.0 — Checked at full size

_2026-12-25 · PR #48_

- A new browser test runs Studyfox with 2,200 cards, the planned size of the Gizmo rescue: importing, listing decks, searching, backing up and restoring must each finish within 1.5 seconds, so a slowdown is caught before it reaches you.
- Measured along the way: a backup of 2,200 cards with study history is about 1.2 MB before images.

## 0.46.0 — A backup folder that stays linked

_2026-12-24 · PR #47_

- In Chrome and Edge, Settings → Backup folder lets you choose a folder (your project's data folder fits). Back up now then saves a checked backup into its backups subfolder without a dialog.
- The folder stays linked after a reload and after Delete all data. When the browser asks for permission again after a restart, a banner with Reconnect puts it right in one click.
- Export backup still saves a file wherever you choose. Firefox and Safari keep using it and say that folder backups need Chrome or Edge.
- The backup folder also keeps each backup's manifest next to it; the development service, the data check and the start script now recognise those files.
- Backups to the folder run one at a time, even across tabs, and a damaged earlier backup is never taken as up to date: a fresh one is saved beside it.
- A long name no longer pushes the Profile page sideways on phones.

## 0.45.0 — Safety copies you can undo

_2026-12-24 · PR #46_

- Before a restore that replaces your data, or "Delete all data", Studyfox now saves a verified copy of your cards, history and images inside this browser.
- Settings → Backup lists the last 3 safety copies, each with a button to restore it. Restoring one first saves another copy, so you can switch back.
- If a safety copy cannot be saved, the action stops until you choose to go on without one.
- "Clear site data" also deletes safety copies, so keep your own backup file as well.
- Tidied the backlog: it now shows what has merged, and the finished GitHub Actions item moved to Done.

## 0.44.0 — Live Gizmo deck sync

_2026-12-15 · PR #45_

- Synced the public Polish, Psychology, Chemistry, and Biology decks with the live Gizmo profile.
- Added 660 new cards and updated 24 changed cards across 612 discovered deck nodes.
- Synced supported profile progress: a 78-day streak, 84-day best streak, 7,061 historical reviews, and 3,555 gems.
- Added the latest Gizmo sync time to the Public decks page.
- Added privacy-safe deck media collection and validation for large snapshot manifests.

## 0.43.0 — Analytics privacy proposal

_2026-12-11 · PR #44_

- Documented the proposed opt-in analytics safeguards and what must be verified before enabling them. Studyfox still does not load Google Analytics.

## 0.42.0 — Local full smoke confidence

_2026-12-02 · PR #42_

- Added a local full smoke gate with coverage floors, production-preview Chromium/mobile/Firefox/WebKit tests, accessibility checks, and a real start-script check.
- Added exact-worktree evidence so `npm run smoke:check` proves the last successful smoke run still matches the current files.
- Fixed WebKit IndexedDB media imports, stabilised browser and unit tests, and kept the expensive full smoke outside GitHub Actions to conserve free-tier minutes.

## 0.41.0 — Reliable startup recovery

_2026-12-02 · PR #41_

- Made the background launcher wait for Vite's reported local address and verify a stable Julia Studyfox page marker before declaring the app ready.
- Kept transient startup and restart states separate from genuine foreign responses, then retried recoverable startup failures once instead of showing the wrong port diagnosis.
- Added copyable fresh-start, status, debug, log, port-owner and targeted PID commands to startup failures and full help, with a direct-script fallback when shell aliases fail to load.

## 0.40.0 — Search discovery

_2026-12-02 · PR #40_

- Added crawlable public product copy and an About page for Julia Studyfox, including search-focused titles and descriptions.
- Added canonical, social, structured-data and sitemap output, with private app routes marked as non-indexable.
- Updated GitHub repository discovery metadata and added Pages SEO end-to-end coverage.

## 0.39.0 — Local social sharing

_2026-12-02 · PR #39_

- Added a Share progress button to Profile. It creates a branded PNG on your device and uses Web Share when available, or downloads the image otherwise.
- Added a Julia Studyfox JSON export format for sharing a selected deck or folder through an ordinary file. The file keeps folders, decks, cards and images, and deliberately excludes schedules, review history, gems and settings.
- Added a dedicated Social planning area covering server-backed accounts and private features, GitHub/PR-only sharing, the Oracle VM architecture, unresolved launch prerequisites and a later Google sign-in option.

## 0.38.0 — Rainy days, weather visitors and your own name

_2026-12-02 · PR #38_

- When it rains, your mascot on Home and Profile opens an umbrella. With the Scenery background it appears while the scene shows rain; with a
  plain or gradient background it appears when live weather says it is raining, and then brings its own little cloud that drips onto it.
- Pick the umbrella in Settings → Appearance, or choose "No umbrella". The Classic umbrella is free and matches your palette; Polka dot,
  Sunshine and Pond (300 gems) and Rainbow and Starry night (500 gems) are in the Gems shop, and can come out of a mystery chest.
- Rain now comes in kinds: fine, slow drizzle, ordinary rain and heavy rain under a darker sky. On windy days the rain falls on a slant, the
  clouds hurry and the umbrella sways in the gusts. Live weather picks all of this for you; you can also choose Drizzle, Heavy rain and Windy
  by hand.
- New visitors for every kind of weather: a snail in drizzle, a duck in the rain, a line of ducklings in heavy rain, an owl peeping out of a tree
  in a storm, a kite on windy days, a rabbit in the snow, an owl in the fog, a hedgehog on clear nights and sheep on cloudy days.
- When it rains, a quiet rain sound plays for 20 seconds, once a visit. Your browser may wait for your first click before it plays. Press the
  sound button to stop it at once.
- Tell the app your name in Settings. It greets you on Home with a little wave, and shows your name in the sidebar, on the avatar, on your
  profile and in the tab title instead of "Julia". Names can be up to 40 characters; the sidebar and Home show the first 12, and Settings
  tells you when a name is longer. Your name is included in backups.

## 0.37.0 — Deploys on every merge, within GitHub's free minutes

_2026-12-01 · PR #36_

- Every pull request is now checked on GitHub before it is merged: all the quality checks, then the browser tests on desktop and phone
  layouts. Draft pull requests are skipped, and a newer push cancels the older check, so no runner time is wasted.
- Merging a pull request still publishes the site straight away. Changes that only touch the backlog or the documentation no longer
  trigger a deploy, and stuck jobs stop sooner.
- New `npm run actions:usage` shows this month's GitHub Actions minutes per workflow, what they would cost if the repository were private,
  and warns before the free 2,000 minutes run out.
- Fixed a rare test failure that could stop a merge from deploying. An image whose stored copy cannot be read now shows as "not loaded"
  instead of causing an error.

## 0.36.0 — Shiba mascot prompt

_2026-12-01 · PR #37_

- Add repository-specific guidance to the example prompt for creating an original animated Shiba mascot.
- Document asset placement, mascot metadata, SVG safety and reduced-motion expectations.

## 0.35.0 — Live weather, background sounds and 15 new mascots

_2026-12-01 · PR #35_

- Live weather is now on by default: Home shows your approximate place, the temperature and the chance of rain, and the animated Scenery
  background (now the default too) follows it. Turn it off, or type a city instead, in Settings → Appearance.
- A new sound button in the top bar loops calming white, pink or brown noise or original background music until you turn it off.
  Turn it on again to pick a different track. The built-in sound catalogue also supports `.opus` tracks.
- 15 new mascots, including five "busy day" mascots that act out a whole day: reading, flashcards, tea, sport, friends and bedtime.
  The new default is Studyfox's day. If you chose the old Studyfox, it stays, now called Studyfox classic.
- The mascot picker shows eight mascots. "Show all" lists every one under Busy day, Everyday, Seasonal and Your uploads.
- 13 mascots can be unlocked with gems in the shop or a mystery chest: 400 or 600 gems, or 800 for a busy-day mascot. If you
  already use one of them, it stays yours.
- The "never backed up" reminder waits until you have 10 cards of your own or 30 minutes of study, rather than appearing after you import
  Public decks.
- Start or manage the app using the new `studyfox` and `sf` aliases as well as `gizmo`.
- Show detailed status for an already-running service and make Enter accept the optional bootstrap offer.
- Add an example prompt for creating an original animated mascot.

## 0.34.0 — Studyfox Pages address

_2026-12-01 · PR #34_

- Update the app's GitHub links and Pages build instructions for the renamed Studyfox repository.
- Preserve existing cards and backups while preparing automatic Pages deployments.

## 0.33.0 — Gems shell test cleanup

_2026-12-01 · PR #33_

- Remove the stale "Gems: 0" placeholder assertion from the shell browser suite.
- Keep the real Gems page and balance covered by the dedicated Gems browser spec.

## 0.32.0 — Verified backup core

_2026-12-01 · PR #32_

- Check backup files after saving through a file picker, and distinguish verified saves from plain downloads.
- Add v1 backup-manifest sidecars and SHA-256 verification for set-based sinks.
- Refuse oversized bundle imports before reading them and retain the existing backup, banner and restore flow.

## 0.31.0 — Gems, quests and streak protection

_2026-12-01 · PR #31_

- Earn Gems for right first tries, streak tiers and quests; track your balance in the top bar and visit the Gems shop.
- Spend Gems on hints, streak freezes and repairs, a mystery chest, and four new palettes. Purchases are local and never use real money.
- Hints give progressive clues without changing the schedule; an answer after a hint does not earn a Gem.
- Streak freezes apply automatically when enough are available to cover a gap. Repair a missed day from the streak calendar.
- Backups include the wallet ledger, while earned Gems are recalculated from review history. A Settings switch hides Gems and hints without
  stopping earnings or streak protection.

## 0.30.0 — Study history

_2026-12-01 · PR #30_

- The History button in the top bar now opens your study history: every session by day, with its decks, answers, accuracy and time
  studied. Open a session to see each answer, how long it took and when the card comes back.
- Restudy the mistakes from a session or a whole day in one click. These are normal reviews, so they update the schedule and your streak.
- Trouble cards lists the cards you missed most in the last 30 days, with a button to study them, and every deck links to its own list.
- A History button on each card shows all of its reviews, when it is next due and how long you are likely to remember it.
- A year calendar shows reviews per day; choose a day to see its sessions. Filter by deck or folder, period or sessions with mistakes.
- Insights point out your trend against last week, the time of day you do best, the question kind that slows you down and the deck
  that improved most, once there is enough data.
- Everything is worked out from the answers already stored in this browser: nothing new is saved and backups are unchanged. The new
  text is in English in the other five languages for now.

## 0.29.0 — Search finds subdecks and works from anywhere

_2026-11-30 · PR #29_

- Search now finds decks with subdecks, and subdecks, by name and description, not only cards. Results are grouped (decks first, then cards)
  and each says where it lives, for example "in Polish › Culture".
- Emoji, accents and capital letters no longer get in the way: "wladze" finds "władze", and a deck called "🥟 Dumplings" is found by "dumplings".
- Open a deck with subdecks and search inside it and everything beneath it. From a deck's own filter, "Search all of …" and "Search all decks"
  carry your words to a wider search.
- A search box in the top bar (a magnifier button on a phone), and the keys `/` and Ctrl/Cmd+K to jump to the search box on screen.
- Archived decks are found too, marked Archived. An image no longer makes its card match the image's hidden id, and results follow changes made
  in another tab.
- Search text is available in all six interface languages.

## 0.28.0 — Social planned: opt-in design, parked

_2026-11-30 · PR #28_

- Planned an optional Social feature (friends, leagues, study groups, shared decks, challenges) on Supabase. It is off by default, and the app stays browser-only until it is built and turned on. Nothing is built or switched on yet.
- The decision is in ADR 0010 and backlog item B25, with the chosen flow, the options set aside and the blockers. Work is parked until a Supabase project, mail and captcha accounts, a legal decision on minors and GDPR, and a moderation owner exist.

## 0.27.0 — Import from Anki, CSV and pasted text; export for other apps

_2026-11-30 · PR #27_

- Import a CSV, TSV, Anki "Notes in Plain Text" or Quizlet text file, or paste lines on Home. The separator, columns and header are detected and can be
  changed, and a preview shows the first cards and anything left out.
- Import an Anki deck package (`.apkg`, exported with "Support older Anki versions") with its decks, folders and images. Cards start as new.
- Anki cloze deletions become fill-in cards with every blank highlighted. Importing the same file again changes nothing.
- Export all cards, a folder or a deck as an Anki package, Anki text or CSV from Settings or the deck and folder pages. The preview says which cards
  are simplified. Schedules and history are not exported; a backup is still the complete copy.
- The new labels fall back to English in the other five languages until they are translated (B22).

## 0.26.0 — Palettes, animated scenery and optional weather

_2026-11-30 · PR #26_

- Pick four light palettes and four dark palettes independently, with a plain, soft-gradient or scenery background.
- Choose a sky and time of day, including rain with a hopping frog. Turn animations off or hold them still while studying.
- Opt in to live weather for a typed city or an approximate IP-based location; Home shows a small weather chip linking to its settings.
  Nothing is requested before you opt in, and your location stays out of backups.
- New appearance and weather labels currently fall back to English in the other five languages; translation, sun-based theme switching,
  contrast and performance follow-ups are tracked in B15 and B22.

## 0.25.0 — A streak calendar and a 64-day head start

_2026-11-30 · PR #25_

- Open the flame in the top bar to see a weekly streak calendar and progress towards today's next gem tier.
- The streak starts with 64 days, then continues with your reviews. Settings → Study can remove those starting days;
  your real review history still counts towards the current and best streak.
- Streak labels and reset controls are available in all six interface languages.

## 0.24.0 — My decks shows only your top-level decks

_2026-11-30 · PR #24_

- My decks, and the deck list on Home, now show one card for each top-level deck, like Gizmo: its name, its cards counted with everything
  inside it, how many are due or new, and a Study deck button. Click the card to open it.
- Subdecks are listed on their parent's page, not on My decks, so the list stays short however many subdecks you have.
- Edit, Archive and Delete for a deck, and Add deck, Rename and Delete for a folder, are now on that deck's or folder's own page.
- Archived decks still have their own list at the bottom of My decks, to restore or delete.

## 0.23.0 — Nine new animated mascots

_2026-11-30 · PR #23_

- Settings → Appearance → Mascot now offers nine more characters that move on their own: Rocket bunny, Sleepy cat, Little robot,
  Happy book, Sparkle cloud and Dancing cactus, plus a Christmas penguin, an Easter chick and a Halloween ghost.
- They hold still when your device asks for reduced motion, like the other mascots.

## 0.22.0 — Phone fixes and "which version is this?"

_2026-11-30 · PR #22_

- The "Version … (build …)" link at the bottom of Home and in Settings is now big enough to tap on a phone.
- The "… is not ready yet" page shows the version, commit, address and build type of the code that is running, so you can tell
  at once whether a device is on an old copy.

## 0.21.0 — Search shows where it matched

_2026-11-30 · PR #21_

- Search results mark the words that matched, in the card or deck title and in the snippet below it.
- When the match is deep inside a long card, the snippet shows the text around it instead of only the start.
- Opening a card from search marks it on its deck page for screen readers too, not just with a coloured border.

## 0.20.0 — Clearer restarts and start problems

_2026-11-30 · PR #20_

- `gizmo restart` shows what is running, each restart step with its time, then checks the app answers and ends with ✓ or ✗.
- After a restart the app shows a short "restarted" notice with **Refresh page**; a changed service script can be applied
  from the app with **Restart service**, postponed with **Later** or dismissed.
- When the app does not start, the log is diagnosed: a taken port moves to the next one, missing packages get one
  `npm install`, a crash one retry; otherwise you get the reason and the log lines that matter.
- `status`, `stop`, `skip` and `logs --errors` explain more, `gizmo start` and `gizmo debug` work, and the version with
  these release notes is shown at the bottom of Home and in Settings.

## 0.19.0 — Gizmo deck order, Study deck everywhere, Profile

_2026-11-30 · PR #19_

- Subdecks are listed in Gizmo's order, and empty subdecks are kept.
- Every deck level has its own page with a **Study deck** button that studies the deck and all its subdecks.
- Profile opens with your stats (streaks, cards, reviews, retention, heatmap) and your decks.
- Flashcards is the default study style.

## 0.18.0 — Works offline on phones

_2026-11-30 · PR #17_

- Bigger touch targets, phone-friendly forms, full-screen dialogs and a compact study view.
- The app can be installed on the home screen and opens without a connection.
- Backup reminders can be postponed for three days.

## 0.17.0 — Six interface languages

_2026-11-30 · PR #18_

- English, French, Polish, Spanish, German and Ukrainian, with a language menu in the top bar and in Settings.
- Trying a language can be undone within 20 seconds; `?lang=en` always brings English back.
- Dates, numbers and plurals follow the chosen language.

## 0.16.0 — Choose your mascot

_2026-11-30 · PR #16_

- Pick a built-in mascot or upload your own in Settings → Appearance; it is kept in backups.
- Start-service improvements.

## 0.15.0 — Keyboard-only study checked

_2026-11-30 · PR #15_

- A browser test studies a whole deck with the keyboard only.
- Escape now closes the Style panel during study.

## 0.14.0 — gizmo shortcut

_2026-11-30 · PR #14_

- The start script is now `./start-gizmo.sh`, and `./bootstrap` adds a `gizmo` shell shortcut that works from any folder.

## 0.13.0 — Julia Studyfox

_2026-11-30 · PR #13_

- The app is now Julia Studyfox, with a new sidebar, top bar, fox mascot and home page.
- Light and dark themes, or match your device.
- Features that are on the way have "coming soon" pages, and the app can be published on GitHub Pages.

## 0.12.0 — Public decks

_2026-11-30 · PR #12_

- Your rescued Gizmo decks (535 decks, 2,705 cards, 66 images) are available offline under Public decks.
- Add new cards from them, with a preview before anything is overwritten.

## 0.11.0 — Older data upgrades safely

_2026-11-30 · PR #11_

- A browser test opens a database from the first app version and checks every card, schedule and setting survives the upgrade.

## 0.10.0 — Safe rendering checked

_2026-11-30 · PR #10_

- A browser test imports cards full of harmful HTML and checks none of it can run, in every study style.

## 0.9.0 — First-run and import checks

_2026-11-30 · PR #9_

- Browser tests for a first visit (create folders, decks and every card type) and for broken or unusual import files.

## 0.8.0 — App keeps running in the background

_2026-11-30 · PR #8_

- `./start` runs the app as a background service that survives closing the terminal and restarts itself when
  dependencies or config change, with a notice in the app first.
- New card files in `data/` are announced in the app.
- `./bootstrap` installs the browsers needed for tests and the Gizmo exporter.

## 0.7.0 — Browser test harness

_2026-11-30 · PR #7_

- Browser tests fail on any console error or outside network request, and can run against the production build.

## 0.6.0 — One command to check everything

_2026-11-30 · PR #6_

- `npm run verify` runs every check by name and shows how to rerun a failure; `npm run t` checks only what changed.
- Guards for privacy, secrets, network use and bundle size.

## 0.5.0 — Test plan

_2026-11-30 · PR #5_

- The test strategy and a staged plan to implement it.

## 0.4.0 — Deleted stays deleted

_2026-11-30 · PR #4_

- Deleted decks and cards no longer come back when the same Gizmo export is imported again.
- Review history is kept after deleting, so streaks and stats stay right; **Bring back what I deleted** undoes it.

## 0.3.0 — Study settings in backups, no remote images

_2026-11-30 · PR #3_

- Backups include your study settings, and restoring a backup brings them back.
- Images from the internet are never loaded; only images stored with your cards are shown.

## 0.2.0 — Card editors for every type

_2026-11-30 · PR #2_

- Create and edit true/false, multi-select, order and match cards, with checks that they can be studied.

## 0.1.0 — Native questions

_2026-11-29 · PR #1_

- True/false, multi-select, ordering and matching questions with keyboard support.
- A one-command start for macOS and Linux.
