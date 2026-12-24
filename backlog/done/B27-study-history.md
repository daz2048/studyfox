# B27 — Study history: sessions, restudy, trouble cards, card history, year calendar, insights

**Status:** Done (PR #30) · **Priority:** P2 · **Size:** L · **Depends on:** none · **Related:**
[B19](../to-do/B19-coming-soon-triage.md) (`history` was a "coming soon" placeholder), [B7](../to-do/B07-study-polish.md) (study scope),
[B22](../to-do/B22-translation-review-and-completion.md) (the new text is English-only in the other five languages so far)

**Delivered:** 2026-11-30, on branch `feat/study-history`; synced with main on 2026-12-01 for release 0.30.0.

## Goal

Replace the top bar's History placeholder with a history that helps you study, not just a list of what you did.

## What Gizmo does

Gizmo's History ("How do I find my past AI Tutor sessions?", help.gizmo.ai 15935432, read 2026-11-30) lists every past **AI Tutor** chat and
step-by-step lesson, newest first, with its type and a progress ring for lessons; tapping one continues it. Flashcard reviews do not appear.
This app has no AI tutor, but every answer is already in `reviewLogs` (card, deck, rating, state before, `correct`, `questionKind`,
`durationMs`, next due date, stability), so it can show much more.

## Decisions

The [decision record](../decisions/study-history.md) preserves the original release plan and its correction after syncing main.

1. **Sessions are derived, never stored.** Answers more than 30 minutes apart start a new session (`SESSION_GAP_MS`). There is no
   Dexie version, no `ExportBundle` change, and history recorded before this feature, or imported, groups the same way. A session can span
   several decks (folder or all-deck study).
2. **Restudy is a normal review.** "Restudy mistakes" and "Study these cards" log the answers, reschedule the cards (FSRS copes with
   early reviews) and count them for the streak. A restudy within 30 minutes joins the same session, so its mistakes clear.
3. **A mistake is a card whose last answer in the session was wrong**: a card missed and then got right later in the session is fine.
4. **Time studying caps each answer at 5 minutes**, so a card left open does not count as an hour of study.
5. **Insights stay hidden without enough data** (sample sizes in [04-study-engine.md](../../docs/04-study-engine.md#history)) rather than
   being shown on too little evidence.
6. Everything stays local and private: no network, nothing new persisted.

## Slices (all built)

| Slice | What                                                                                                                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1    | Timeline at `/history`: sessions grouped by day with decks, answers, cards, new cards, accuracy, time and kinds; totals; windowed loading with "Show older sessions"                                                 |
| H2    | `/history/session/<key>`: every answer in order (card, right or wrong, rating, kind, deck, time, next review, repeats); "Restudy N mistakes" per session and per day through `/study/cards` and `buildCardListQueue` |
| H3    | Filters in the address: deck or folder, period (7/30/90 days, all), only sessions with mistakes, a single day                                                                                                        |
| H4    | Trouble cards at `/history/trouble`: top 20 over 30 days, ranked by misses plus lapses; "Study these cards"; linked from each deck page                                                                              |
| H5    | Card history dialog from every card list: reviews, state, next review, how long it is remembered, stability chart                                                                                                    |
| H6    | Year calendar: last 12 months or any year since the first review, starting streak days marked, keyboard navigation, choosing a day filters the timeline; on touch screens a date picker chooses the day              |
| H7    | Insights: this week against last, best part of the day, slowest and most-missed question kind, most improved deck                                                                                                    |

## Evidence

- Unit: `apps/web/tests/history.test.ts` (session splitting, caps, mistakes, midnight, narrowing, edge-complete loading, trouble ranking,
  insight thresholds, calendar cells, the card-list queue). Components: `apps/web/tests/historyPage.test.tsx`.
- Browser: `apps/web/e2e/history.spec.ts` studies a deck with one miss, finds the session, opens it, restudies the miss (the session then
  has no mistakes left), checks trouble cards and a card's history; `mobile.spec.ts` checks the history pages on a phone (44 px controls,
  the date picker that replaces tapping the calendar's small squares); `shell.spec.ts` no longer lists History as a placeholder.

## Later (not built)

- Translate the `history` namespace into fr, pl, es, de and uk ([B22](../to-do/B22-translation-review-and-completion.md)).
- Export history as CSV; resume an unfinished session; a "practice only" restudy that leaves the schedule alone.
