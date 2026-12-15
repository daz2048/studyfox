# 04 — Study engine

Implemented in `packages/core` (pure, unit-tested) and driven by `apps/web/src/features/study`.

## Scheduler

- Library: `ts-fsrs` **v6** (FSRS-7 by default). v6 replaced the v5 `fsrs()/createEmptyCard()` API with an async
  `DefaultScheduler()`; its card uses `Date` objects and fields like `stabilityFast`, `scheduledDays`, `learningStep`.
- `createScheduler()` wraps it behind a small interface (`newSchedule`, `review`, `preview`, `retrievability`) working on the flat
  epoch-ms `Schedule` stored in IndexedDB, so the algorithm is swappable and the stored shape is stable.
- Defaults: desired retention 0.9, maximum interval 36500 days, no fuzz.

## Unit of scheduling and progressive blanking

The **card** is scheduled (not each blank). Gizmo's "progressive testing" is mirrored by `blankCount()`:
a new card blanks one highlight; the number grows with stability until every highlight is blanked at ≥ 21 days of stability.

## Question kinds (`buildQuestion`)

| Mode              | Behaviour                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `flashcard`       | Show front, reveal back, user rates 1–4                                                                             |
| `typing`          | Highlights blanked (progressively); user types each blank                                                           |
| `multiple_choice` | One highlight blanked; wrong options are other highlights from the deck of similar length, never from the same card |
| `mixed`           | Randomly typing or multiple choice                                                                                  |

Fallbacks: no highlights → flashcard; multiple choice without distractors → typing.

`flashcard` is the default style (Settings → Question style changes it; Style in a session changes it for that session only).

**Study deck** is on every deck page, at any level, as on Gizmo: on a deck with subdecks it studies the deck's own cards and every
subdeck below it, in Gizmo's order; it stays in place but is disabled while there is nothing to study.

True/false, multi-select, order and match cards have no highlights, so they get their own question in every mode except
`flashcard` (Gizmo only does this in Mixed; the deviation keeps their options and items from staying hidden behind a flip).
A card too small to quiz (multi-select with fewer than 2 options or no right answer; order or match with fewer than 2 distinct
items or right-hand sides) falls back to a flashcard. Image questions still study as flashcards via `cardFace`.

| Kind           | Question                                                                                                     | Answer UI                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `true_false`   | The statement                                                                                                | True / False buttons (T/F or 1/2)         |
| `multi_select` | Options shuffled; right indices tracked                                                                      | Checkboxes (1–9 toggle), Check with Enter |
| `order_items`  | Items shuffled, never already in order; solution kept as text                                                | Up/down buttons per item, Check           |
| `match_pairs`  | Left items in card order, right items shuffled (never already lined up); at most `MAX_MATCH_PAIRS` (8) pairs | A select per left item, Check             |

## Grading

Typing answers are normalised (case, accents, punctuation, whitespace). One typo is forgiven for answers of ≥ 6 characters.
Wrong → **Again (1)**, typo accepted → **Hard (2)**, exact → **Good (3)**; Easy (4) is only a manual choice. Multiple choice,
true/false and multi-select (the exact set of right options): correct → Good, wrong → Again. Order and match are scored by the
share in the right place (items compared by text, so identical items are interchangeable; an unanswered pair is wrong):
all right → Good, at least half → **Hard**, less → Again. The review log's `correct` is true only when everything was right, so a
partly right answer is logged `correct: false` with rating 2, and still counts as retained in the deck retention figure (retention
counts any rating above Again). Flashcard mode: the user picks 1–4.

## Session

Queue = due cards first, then up to N new cards/day (default 20). Cards due again within ~10 minutes are re-queued. Keyboard-first
(1–4, Enter, Space), undo of the last answer, end-of-session summary. Each answer persists the new schedule and a review log atomically.

The **Style** button in the session header switches the question style (the same four choices as Settings) for the rest of the
session without saving it; the question on screen, or the next one while feedback is showing, is rebuilt in the new style.
Escape closes the Style panel and returns focus to the button, so the switch works from the keyboard alone.

With the Scenery background, **Hold still while I study** (on by default) pauses the moving scenery on `/study` pages, so rain and visitors never compete with a
question ([B15](../backlog/partially-done/B15-themes-and-weather-scenery.md)).

## Stats

Due today, new available, streak, last-30-days heatmap, retention per deck (all derived from `reviewLogs`).

**Streak.** Consecutive local days with at least one review, ending today; a day not yet reviewed keeps it alive until midnight. It
starts from the live Gizmo profile captured with the deck snapshot: 78 days with an 84-day best streak. The first time the app opens it
stores `streak.seed = { days: 78, bestDays: 84, anchor }` in the local `settings` table. The `anchor` is the day of the first review here
(or today), and the 78 days before it count like review days. Existing untouched 64-day seeds upgrade once; a reset seed stays at zero.
Settings → Study → "Reset streak to 0" sets both `days` and `bestDays` to 0 (real reviews still count), and the seed is never added again.
The imported historical review baseline is 7,061 answers. Seed values are not part of backups.

Clicking the streak chip in the top bar opens the streak dialog, laid out like Gizmo's: four Sunday-to-Saturday weeks with a flame or
gem per day and today ringed, and "N questions to get <tier>" for today. A day's gem tier comes from its review count only (Flame 1,
Topaz 25, Sapphire 50, Amethyst 100, Pearl 165; `streakTiers.ts`); nothing is stored and it never changes what counts as a streak day.

## History

The top bar's History icon opens `/history` ([B27](../backlog/done/B27-study-history.md)); `features/history` holds it. Gizmo's History lists only
past AI Tutor chats and lessons; here everything comes from `reviewLogs`, so nothing new is stored and the `ExportBundle` is unchanged.

- **Sessions are derived** (`sessions.ts`): answers sorted by `reviewedAt` split wherever two answers are more than 30 minutes apart
  (`SESSION_GAP_MS`). A session's key is its first answer's time, used in `/history/session/<key>`. Time studying sums `durationMs` with each
  answer capped at 5 minutes. A card counts as a mistake when its **last** answer in the session was wrong. A session belongs to the
  day it started. Imported and older history groups the same way.
- **Loading** reads only a window through the `reviewedAt` index (the last 30 days by default) and then just past each edge, so a
  session cut by the window is still complete. "Show older sessions" jumps to the 30 days ending at the next older answer.
- **Filters** live in the address: `deck` (a deck id, or `folder:<id>` for a folder with its subdecks, narrowing each session to those
  answers), `range` (7, 30, 90 days or all), `day` (set by the year calendar) and `mistakes=1`.
- **Restudy** ("Restudy N mistakes" per session or day, "Study these cards" for trouble cards) opens `/study/cards` with the card ids in
  the router state. `buildCardListQueue` asks exactly those cards in that order, due or not, skipping deleted ones and ignoring the
  new-card allowance. The answers are normal reviews: logged, rescheduled and counted for the streak.
- **Trouble cards** (`trouble.ts`): over the last 30 days, cards with at least two answers and a miss, ranked by misses plus lapses
  (Again on a learned card), then a lower success rate, then a slower median time; the top 20. Also reachable from a deck's page.
- **Card history**: a History button on each card in a deck, session or trouble list shows every review, the card's state and next
  review, how long it is remembered (FSRS stability) and stability after each review as a small chart.
- **Year calendar**: reviews per day for the last 12 months or a chosen year, with starting streak days in amber; arrow keys move
  between days and choosing one filters the timeline to it. On a touch screen the squares are too small to tap, so they are a picture and
  a date field chooses the day.
- **Insights** (`insights.ts`) over the last 90 days, each hidden until there is enough data: this week against last week (at
  least 20 answers), the part of the day with the best accuracy (at least two parts with 30 answers each), the slowest and the
  most-missed question kind (at least two kinds with 10 answers each), and the deck whose accuracy rose most this month against the
  month before (10 answers each, a rise of at least 5 points).

## Gems

Gizmo calls its currency Coins: one per question right on the first try in Memorise, spent in a Shop on streak freezes, repairs, hints,
hearts and cosmetics, with real-money coin packs. Here the local, optional currency is **gems**: no money and no hearts. The implementation
is in `features/gems/`; prices and earning rules are in `rules.ts`, cosmetic prices in `cosmetics.ts`.

- **Derived earnings.** Gems are recomputed from `reviewLogs`; only grants, purchases, uses and chest results are stored in `gemLedger`.
  Balance is derived earnings plus the signed ledger total, so a backup cannot drift.
- **Starting grant.** The first start grants the live Gizmo balance of 3,555 gems and one streak freeze, once. An existing untouched
  494-gem seed is upgraded once without changing later spending or uses. Only reviews from that day onward earn gems; imported history
  never pays out.
- **Earning.** One gem for each right first try per card per local day, except flashcards and answers after a hint. Daily streak-tier
  bonuses and automatically credited daily, weekly and streak quests are derived from review history.
- **Shop.** `/gems` sells streak freezes, repairs, hints, a mystery chest and looks, grouped as palettes, mascots, busy-day mascots and
  umbrellas: four palettes, 13 built-in mascots (Rocket bunny, Sparkle cloud, Dancing cactus, Midnight shiba, Professor fox and Beanie penguin for
  400; the Christmas penguin, Easter chick and Halloween ghost for 600; the busy-day Penguin, Round fox, Round penguin and Red fox for 800)
  and five rain umbrellas (Polka dot, Sunshine and Pond for 300; Rainbow and Starry night for 500).
  The other 14 mascots, including the default Studyfox's day, and the Classic umbrella stay free. The list lives in `COSMETICS`
  (`features/gems/cosmetics.ts`).
- **Rain umbrellas.** When it rains the Home and Profile mascot holds the umbrella chosen in Settings → Appearance (or none). With the
  Scenery background it opens while that scene is drizzle, rain, heavy rain or a storm, picked by hand or from live weather. With another background it opens
  only when live weather says it is raining, and then brings its own small cloud that drips onto it, since the background shows no rain.
  The choice is a device preference in `appearance` (`localStorage`), like the palette, never in a backup (`features/mascots/umbrellas.ts`).
  Purchases check balance and write the ledger in one transaction. Chest results use `crypto.getRandomValues` and are stored, including
  the result, in the ledger; a chest can also give a look you do not own yet.
- **Locked looks already in use.** The first time mascot locks apply on a device, a locked mascot that is already chosen is granted for free
  (a zero-gem `grant`), so nobody loses it. After that, a locked palette, mascot or umbrella that is not owned (say, from an older backup)
  falls back to the default (`CosmeticGuard`, `settleLockedMascot`).
- **Developer gems.** For testing, typing `studyfoxdev` on the Gems page (or tapping the balance seven times within three seconds) opens a
  Developer panel that adds 100, 1,000 or 10,000 gems. Each is a `grant` with item `dev-grant`, so it is visible in the ledger and backups.
  It works in every build: gems exist only on the device, so it can only change your own balance.
- **Streak protection.** Freezes automatically cover a gap only when enough inventory exists for the whole gap. Repairs can cover a missed
  day from the streak dialog. Protected days count like reviews but do not earn review tiers.
- **Hints.** The study Hint button reveals a progressive clue for supported question types. It never gives away the full answer, does not
  change scheduling, and marks the review so it earns no gem. Flashcards and true/false questions have no hints.
- **Off switch.** Settings → Study hides the chip, shop, hints and locked palettes, mascots and umbrellas. Earnings continue and freezes still apply.
