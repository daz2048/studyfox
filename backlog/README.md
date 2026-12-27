# Backlog

Pick-up-ready items for the next PRs, one file per item, ranked by value for this app (a private, browser-only, single-user flashcard app whose
content is mostly Q&A and fill-the-blanks cards). Gizmo references in the items are help-centre articles (help.gizmo.ai, read Nov 2026).
This folder replaces the old single `07-backlog.md`; every item kept its ID and its text, and finished items keep their full plan.

## How the catalog works

Feature decisions are recorded in [decisions/](decisions), starting with [Study history](decisions/study-history.md).

- **The folder is the status.** An item normally lives in exactly one of [to-do/](to-do), [partially-done/](partially-done) or [done/](done).
  Large feature programmes can keep their detailed records in a dedicated folder, as B25 does in [social/](social); the catalog row remains the
  status source. Done items keep their complete plan, decisions and evidence; they are never deleted.
- **The item file owns the facts:** its header line holds status, priority, size, dependencies and related items. This index mirrors them for
  scanning and is the only place that holds **rank** (pickup order). When they disagree, the item file wins and the index is stale.
- **IDs are permanent.** `B1`–`B27` are never reused or renumbered; file names are `B<nn>-<slug>.md`. The next free ID is **B28**.
- **Moving an item:** when work starts landing, `git mv` the file to the right folder, update its `Status:` line, update its row here, and fix
  inbound links (`grep -rn "B12-" backlog README.md`). An item with several slices moves to `partially-done/` with its first merged slice and to
  `done/` with its last; its progress log records each slice.
- **Pick-up contract for every item:** read [AGENTS.md](../AGENTS.md); anything touching the `ExportBundle` contract or the Dexie schema follows its rules
  (version bump plus migration; new `version(n)` plus a migration test); `npm run verify` stays green; never commit or push without explicit approval.

### Priorities

| Priority | Meaning here                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------ |
| P0       | Data loss or a privacy leak is happening or imminent; stop and fix                                     |
| P1       | Protects your data or the project's ability to ship safely: backups, recovery, integrity, tests and CI |
| P2       | Useful capability with a clear payoff                                                                  |
| P3       | Optional, exploratory, gated on real data, blocked, or independent of the main path                    |

Sizes are relative: **S** a few files, **M** a feature with UI and tests, **L** a new subsystem. Rank is the pickup order among open items and
changes whenever you re-rank; priority changes only when the reason for it changes.

## Catalog

### To do (ranked)

| Rank | ID                                                    | Item                                                             | Priority | Size | Depends on                                       |
| ---- | ----------------------------------------------------- | ---------------------------------------------------------------- | -------- | ---- | ------------------------------------------------ |
| 4    | [B16](to-do/B16-always-on-start-service.md)           | Always-on start service: survives terminal, restarts with notice | P2       | M    | none; V1–V7 built, V8–V10 open                   |
| 5    | [B3](to-do/B03-print-pdf.md)                          | Print / save as PDF                                              | P2       | S    | none                                             |
| 6    | [B7](to-do/B07-study-polish.md)                       | Study polish: hide options, study scope (hints built in B24)     | P2       | S–M  | none                                             |
| 7    | [B18](to-do/B18-offline-awareness.md)                 | Offline awareness: connection popups, pause option               | P2       | M    | none; planned, nothing built                     |
| 8    | [B13](to-do/B13-import-automation.md)                 | Import automation: new exports, images, folder pick              | P2       | M    | none; B12 S3 (linked folder) is built            |
| 9    | [B22](to-do/B22-translation-review-and-completion.md) | Translation review and completion (AI hand-off prompt)           | P2       | M    | none; B21 is built                               |
| 11   | [B2](to-do/B02-image-questions.md)                    | Image questions: label editor and study kind                     | P3       | L    | rescued data decides                             |
| 12   | [B6](to-do/B06-practice-test-without-ai.md)           | Practice test without AI                                         | P3       | M    | none                                             |
| 13   | [B8](to-do/B08-notes.md)                              | Notes                                                            | P3       | M    | real export contains notes                       |
| 14   | [B9](to-do/B09-optional-ai-byok.md)                   | Optional AI, bring your own key                                  | P3       | L    | provider and key ADR (blocked)                   |
| 15   | [B10](to-do/B10-native-windows-support.md)            | Native Windows support                                           | P3       | M    | none; independent, do B11 T2 first               |
| 16   | [B19](to-do/B19-coming-soon-triage.md)                | Turn "coming soon" requests into decisions                       | P3       | S    | none; fed by GitHub issues                       |
| 17   | [B23](to-do/B23-mobile-follow-ups.md)                 | Mobile follow-ups: moving cards to a phone, gestures, nav        | P3       | M    | real phone use decides                           |
| 18   | [B25](social/B25-social.md)                           | Social: friends, feed, leagues, groups, shared decks, challenges | P3       | L    | ADR 0010 proposed; local sharing merged (PR #39) |

### Partially done

| Rank | ID                                                                | Item                                                         | Priority | Size | Delivered here                                                                                                                                                                                                                                                                                                                          | Remaining                                               |
| ---- | ----------------------------------------------------------------- | ------------------------------------------------------------ | -------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 2    | [B12](partially-done/B12-automatic-backups-and-restore-safety.md) | Automatic backups and restore safety                         | P1       | L    | S1 verified backup core and manifest (PR #32); S2 safety snapshots before a replace-restore and Delete all data, with undo (PR #46); S3 linked backup folder in Chrome and Edge, with Reconnect (PR #47); S4 images saved beside each backup and restored from the folder (PR #49); S5 automatic backups while the app is open (PR #50) | S6–S8 restore assistant, check command, readable mirror |
| 20   | [B15](partially-done/B15-themes-and-weather-scenery.md)           | Themes: weather scenery, motion control, auto theme          | P3       | L    | T1 (light, dark, device; Studyfox PR); palettes, scenery, live weather and the Home chip built (T2, T3); T4, T5 open                                                                                                                                                                                                                    | T4–T5                                                   |
| 9    | [B4](partially-done/B04-csv-tsv-import-and-export.md)             | CSV/TSV/Anki text import and export                          | P2       | M    | File, paste and Anki-text/CSV import with preview, and Anki-text/CSV export (PR #27)                                                                                                                                                                                                                                                    | Native Anki check                                       |
| 14   | [B14](partially-done/B14-anki-package-apkg.md)                    | Anki package (.apkg) export and import                       | P3       | L    | A1 export and A2 import, legacy format, content only (PR #27)                                                                                                                                                                                                                                                                           | Native Anki check                                       |
| 10   | [B24](partially-done/B24-gizmo-gamification.md)                   | Motivation: Gems and shop; XP, solo leagues, monsters remain | P2       | L    | Gems, shop, hints and streak protection (PR #31)                                                                                                                                                                                                                                                                                        | XP, collection, badges, leagues                         |

Items arrive here with their first merged slice (B13 is also sliced but has not landed yet). B17 is done: PR CI shipped and the weekly smoke was dropped
to stay within the free Actions minutes.

### Done

| ID                                                  | Item                                                  | Priority | Size | Delivered                      |
| --------------------------------------------------- | ----------------------------------------------------- | -------- | ---- | ------------------------------ |
| [B1](done/B01-editors-for-native-card-types.md)     | Editors for multi-select, order, match and true/false | P2       | M    | PR #2, 2026-11-30              |
| [B5](done/B05-data-integrity-gaps.md)               | Data-integrity gaps (a–d)                             | P1       | M    | PR #3 and PR #4, 2026-11-30    |
| [B11](done/B11-test-tiers-and-full-smoke-gate.md)   | Test tiers and full smoke gate                        | P1       | L    | PRs #6–#42 and #48, 2026-12-25 |
| [B17](done/B17-github-actions-ci.md)                | GitHub Actions: thrifty PR CI                         | P1       | S    | PR #36, 2026-12-01             |
| [B20](done/B20-choosable-mascots.md)                | Choosable home-page mascots, built-in and uploaded    | P3       | M    | PR #16, 2026-11-30             |
| [B21](done/B21-interface-languages.md)              | Interface languages: en, fr, pl, es, de, uk           | P2       | L    | PR #18, 2026-11-30             |
| [B26](done/B26-search-across-decks-and-subdecks.md) | Search across decks and subdecks                      | P2       | L    | PR #29, 2026-11-30             |
| [B27](done/B27-study-history.md)                    | Study history: sessions, restudy, trouble cards       | P2       | L    | PR #30, 2026-12-01             |

Also built, without a backlog item: native true/false, multi-select, order and match study questions; `ExportBundle` v4 (study settings in
backups; deleted decks and cards stay deleted and keep their review history); remote images blocked; the in-session question-style switch
([04-study-engine.md](../docs/04-study-engine.md)).

## Suggested order

1. **B12** slice S6 (restore assistant and restore drill) and S7 (CLI check), **before you rely on your real Gizmo bundle**. S1 (verified
   backups), S2 (safety copies that undo a replace-restore or Delete all data), S3 (a linked backup folder, Chrome and Edge), S4 (images saved beside
   each backup and loaded back on restore) and S5 (automatic backups into that folder while the app is open) are done. The folder is the copy that survives
   "Clear site data"; the restore assistant is what makes it quick to use after one.
2. **B3** print / PDF: small, and doubles as a human-readable copy.
3. **B7** hide options and study scope: small study-quality wins that need no AI (hints are built in B24).
4. **B18** offline awareness: popups for lost and restored connection with a continue-or-pause choice. Editing offline is safe (all data is local,
   nothing to sync), so it adds awareness, not a limited mode; it also gives B9 and B15 their shared online signal.
5. **B13**, then **B2**, **B6**, **B8**, **B9** as the rescued data and your needs dictate. B4 and B14 are built: check an export in a real Anki and record the version
   in their files.
6. **B25 Social** is parked at phase 0 for the authenticated service. Its local progress/deck sharing
   slice is merged (PR #39). The self-contained planning folder is [B25 Social](social/).

Re-rank after the rescue: once a real bundle exists, `typeHistogram()` in
[bundleStats.ts](../tools/gizmo-export/src/normalize/bundleStats.ts) shows which card types you actually use. If nearly all are Q&A or
fill-the-blanks, B2 drops and B3/B7 rise.

B10 is independent of feature-parity work; prioritise it when native Windows support is a goal. B11 slice T2 overlaps with it (a Bash-free `verify`
runner): do T2 first and trim B10 accordingly.

## Formats at a glance

Native `ExportBundle` JSON is the backup and restore format; Anki is interchange only. Decision and reasoning:
[B12](partially-done/B12-automatic-backups-and-restore-safety.md#decision-which-formats).

| Need                     | Format                                          | Item                                                              |
| ------------------------ | ----------------------------------------------- | ----------------------------------------------------------------- |
| Backup, restore, migrate | `ExportBundle` JSON + manifest + `media/` files | [B12](partially-done/B12-automatic-backups-and-restore-safety.md) |
| Move cards in or out     | Anki plain text, Quizlet CSV/TSV                | [B4](partially-done/B04-csv-tsv-import-and-export.md)             |
| Exit ramp to Anki        | `.apkg`                                         | [B14](partially-done/B14-anki-package-apkg.md)                    |
| Read without software    | Print/PDF, Markdown mirror                      | [B3](to-do/B03-print-pdf.md), B12 S8                              |

## Not code: your actions

- Send the Gizmo data request ([gizmo-data-request.md](../docs/gizmo-data-request.md)).
- Run `login` → `recon`, then implement the real `gizmo-v1` mapper from the redacted fixtures (needs your run).
- Run the export, `verify`, and commit `data/bundles/gizmo-export-<date>.json` (a commit needs your explicit approval).
- Import the real bundle into the app and study a session to confirm the Phase 1 acceptance criteria on real data.
- Link your backup folder in Chrome or Edge (Settings → Backup folder, the project's `data/` folder is the intended choice), choose "Allow on every visit",
  back up, restart the browser and check the Reconnect banner (B12 S3 was tested against a stand-in folder, not the real picker).
- Decide the [B12 open decisions](partially-done/B12-automatic-backups-and-restore-safety.md#open-decisions-recommended-default-first), and accept or amend the formats decision (it becomes ADR 0006 in B12 S1).

## Not planned

Friends, leagues against other people, groups, shared decks, challenges and accounts are planned as an opt-in feature in
[B25](social/B25-social.md) ([ADR 0010](../docs/adr/0010-optional-social-self-hosted.md)). Monster Hunt battles, cross-device sync, scheduled or unattended Gizmo scraping;
anything that commits or pushes on its own. Solo XP, levels, badges, solo leagues and a collection remain in
[B24](partially-done/B24-gizmo-gamification.md). See [01-product-scope.md](../docs/01-product-scope.md).
