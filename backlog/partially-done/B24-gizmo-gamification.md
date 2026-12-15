# B24 — Gizmo-style motivation: XP and levels, gems and a shop, solo leagues, monster collection

**Status:** Partially done (Gems and shop built; awaiting PR) · **Priority:** P2 · **Size:** L · **Depends on:** none to start (the streak,
review logs and profile already exist) · **Related:** [B15](B15-themes-and-weather-scenery.md), [B20](../done/B20-choosable-mascots.md)

**Pick-up contract.** Read [AGENTS.md](../../AGENTS.md). Anything stored goes in Dexie with a new `version(n)` and a migration test; anything in
backups needs an `ExportBundle` bump and a migration. Every label is an i18next key in all six languages. `npm run verify` stays green.
Never commit or push without explicit approval.

## Why

Gizmo keeps students coming back with game rewards, and the user wants the same motivation here. The app already has the raw material:
every review is logged locally (`reviewLogs`), there is a day streak and a best streak, and the Profile page has a Stats tab to show more.

## What Gizmo shows (profile → Stats tab, read-only look, 2026-11-30)

| Gizmo element      | What it shows                                                                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Level and XP       | "Level 17", "193k XP", a level name ("Legend")                                                                                                             |
| Coins and Shop     | A coin balance next to a Shop link; the top bar shows the same balance                                                                                     |
| League             | "Cloud League" with a countdown ("7 days"): a weekly league                                                                                                |
| Monster collection | Collectables unlocked by streak length: Chick 1, Dolphin 2, Octopus 5, Ninja 10, Wolf 20, Dragon 30, Lampfish 50, Unicorn 75, Monster 100, Wizard 365 days |
| Badges             | Aura, Best streak, Cards (total cards), Crowns                                                                                                             |

Gizmo's leagues rank you against other students. This item stays **solo**: weekly personal tiers
and targets, never other people. Leagues against other people are part of [B25](../social/B25-social.md) (opt-in, needs accounts) and reuse this item's XP.

## Design rules

- **Local and private.** Everything is computed or stored in this browser; nothing is sent anywhere. No real-money purchases.
- **Derived where possible.** Earned gems, XP, level, league result and unlocked monsters are recomputed from `reviewLogs` and streak
  history. The `gemLedger` stores only the starting grant, spending, uses and chest results.
- **Never punishing.** Losing a streak or a league week is shown gently; nothing already earned is taken away.
- **Optional.** A Settings switch hides all of it for anyone who finds it distracting; studying works exactly the same either way.
- **Original artwork.** Gizmo's monsters, names and images are not copied; use our own collectables (the fox family, mascots).

## Slices

1. **XP and levels.** XP per review (more for a correct answer, a bonus for finishing a session and for due cards), levels on a curve with
   level names; shown on Profile → Stats and as a small chip in the top bar. Pure functions over `reviewLogs`, unit-tested.
2. **Collection.** (Already built from this slice: the streak follows the live 78-day Gizmo seed, preserves an 84-day best streak, and has a reset in Settings; the streak dialog shows
   daily gem tiers Flame to Pearl by review count; see [04-study-engine.md](../../docs/04-study-engine.md). The monster collection below is not built.) Collectables unlocked at streak milestones (1, 2, 5, 10, 20, 30, 50, 75, 100, 365 days), based on the best streak so
   they stay unlocked; a "Collection" section on Profile with locked silhouettes and the day count still needed.
3. **Badges.** Best streak, total cards studied, retention, "crowns" for a deck fully studied; derived, shown on Profile.
4. **Solo leagues.** A weekly league (Monday to Sunday, local time): tiers named after weather or animals, promotion by beating your own
   recent weekly XP, a countdown and a week summary. No other players.
5. **Gems and shop (built).** Gems are earned from first-try correct answers, streak tiers and quests. `/gems` sells freezes, repairs,
   hints, a mystery chest, four palettes, mascots and rain umbrellas for the mascot; streak protection, hints and the Settings switch are implemented. The Dexie ledger is v4
   and backups use `ExportBundle` v7. See [the Gems design](../../docs/04-study-engine.md#gems).
6. **Top bar (partly built).** The Gems coming-soon entry is replaced by the balance chip. The level chip remains open with XP and
   levels.

## Open decisions

The Gems-specific choices are settled: local derived earnings, a 3,555-gem start from the live Gizmo profile, all listed shop categories, backup inclusion, and the
visibility switch on by default. Remaining decisions concern XP, levels, collectables, badges and solo leagues.

## Done when

All slices are built, with unit tests for derived numbers and an e2e covering the resulting profile; `npm run verify` is green.
