# 06 — Roadmap and acceptance criteria

Status legend: ✅ done · 🟡 built, needs your input/verification · ⏳ not started

## Phase 0 — Bootstrap + data rescue

| Item                                                                                 | Status                                                                                                                       |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Repo scaffold, tooling, docs, verify script                                          | ✅ (PR CI in [ci.yml](../.github/workflows/ci.yml); full smoke stays local: [B17](../backlog/done/B17-github-actions-ci.md)) |
| `core` bundle schema, content helpers, scheduler wrapper, question engine (29 tests) | ✅                                                                                                                           |
| `gizmo-export` recursive capture, lossless snapshots, mapper, media and verification | 🟡 exercised against real Gizmo; final PR verification pending                                                               |
| Send Gizmo the data request ([gizmo-data-request.md](gizmo-data-request.md))         | ⏳ you                                                                                                                       |
| `imports_gizmo_ai` dated archive and four generated public-deck bundles              | 🟡 first snapshot created; no unsupported cards or missing media                                                             |
| Commit and open the reviewed rescue/public-catalog PR                                | ⏳ after `npm run verify` and Playwright pass                                                                                |

**Accept:** every owned deck/card endpoint is recursively captured; every direct card and image is
reconciled; the exact source snapshot records other material; bundles are zod-valid with 0 unmapped
card records; `npm run verify` is green.

## Phase 1 — MVP app

Status: ✅ built and verified with synthetic data (102 unit tests incl. a 2200-card scale test, and the Playwright round trip).
Still to do: import your **real** bundle once the rescue has produced it.

Dexie DB + persistence + backup/restore; idempotent bundle import; deck/folder/card CRUD for Q&A + Fill-the-blanks with a highlight editor;
Memorise session (flashcards-only, typing, MCQ) with FSRS; due queue; search; basic stats.
Public decks is now an offline, generated catalogue using the same previewed merge/overwrite pipeline.

**Accept:** import a real bundle → study a full session → backup → wipe DB → restore → identical state (Playwright e2e); `npm run verify` green.

Known gaps (accepted for now):

- Image questions import and list but remain read-only and study as flashcards.

## Phase 2 — Parity

Status: true/false, multi-select, order and match have native study questions and editors, alongside `ExportBundle` v4 (study settings
in backups; deleted decks and cards stay deleted and keep their review history) and an
in-session question-style switch. Each remaining item is written up with its Gizmo reference, code
pointers and acceptance criteria in [backlog/](../backlog/README.md), one file per item.

Appearance: palettes (four light, four dark), a plain, gradient or animated scenery background, and live weather (on by default) with a Home weather chip are built
([B15](../backlog/partially-done/B15-themes-and-weather-scenery.md)); following the sun for light/dark and the polish pass remain.

Remaining: automatic, verified backups with restore safety and import automation (B12, B13; ahead of importing real data); image-question
editor and study kind (label editor); print/PDF; offline awareness popups (B18); notes; star/move/bulk edit.
Built: CSV/TSV, Anki text, pasted-line and Anki `.apkg` import, and Anki text, CSV and `.apkg` export (B4, B14; a real-Anki check is yours).

## Phase 3 — Optional AI (BYOK, browser → provider)

Magic Import (paste/PDF → cards), AI distractors, AI tutor. Only after a decision on provider and key handling.

## Risks

| Risk                                | Mitigation                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| Gizmo ToS vs automation             | Track A first; read-only, throttled, own content, assisted mode; your call to run |
| Gizmo changes UI/API mid-extraction | Raw capture is lossless; normaliser re-runnable                                   |
| IndexedDB data loss                 | persist(), fixed origin, committed JSON backups, backup nag, restore e2e test     |
| Unknown payload format              | Recon before the content mapper (ADR 0003, ADR 0006)                              |
| Review history not obtainable       | Accept a fresh FSRS schedule; the content is what matters                         |
| Images are large                    | Lazy per-root catalogue chunks; content-addressed archive and IndexedDB Blobs     |
| Session expiry during export        | Resumable extract with checkpoint                                                 |
