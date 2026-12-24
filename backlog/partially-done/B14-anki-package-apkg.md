# B14 — Anki package (.apkg) export, and later import

**Status:** Partially done (A1 export and A2 import built; real-Anki acceptance is yours) · **Priority:** P3 · **Size:** L · **Depends on:** [B4](B04-csv-tsv-import-and-export.md) (shared HTML↔Markdown and cloze mapping, the preview UI) · **Related:** [B12](B12-automatic-backups-and-restore-safety.md#decision-which-formats), [B2](../to-do/B02-image-questions.md)

**This is an exit ramp and interchange format, not a backup.** Your cards survive an app change only if they can leave in a form another tool reads;
`.apkg` is that form. The only complete backup stays the native `ExportBundle` (reasons in
[B12](B12-automatic-backups-and-restore-safety.md#decision-which-formats)). Build [B4](B04-csv-tsv-import-and-export.md)'s Anki plain text first; this
item only earns its cost if you want images and Anki's own deck structure, or scheduling carried over.

**Pick-up contract.** Read [AGENTS.md](../../AGENTS.md), [03-data-model.md](../../docs/03-data-model.md) and
[04-study-engine.md](../../docs/04-study-engine.md). No commit or push without approval; `npm run verify` green. This item adds dependencies: record
them in an ADR (size, licence, why) before adding them.

## Format facts (Anki manual, checked 2026-11-30; re-check before building)

- A deck package is `.apkg` (one deck and its children); a collection package is `.colpkg`, and importing one **replaces** the whole Anki
  collection. We only ever write `.apkg`.
- Importing an `.apkg` **adds** to the collection and merges notes that were imported before, keeping the version with the newest modification
  time. A stable GUID per note is therefore what makes re-export idempotent.
- Export options in Anki: include scheduling, include media, and **"Support older Anki versions"**: on writes the legacy format, off writes the
  modern one (faster, compressed media, unreadable by older clients). Writing the **legacy** package (zip with a SQLite `collection.anki2`, a
  `media` map and numbered media files) is the plan: simpler to produce, still imported by current Anki. Confirm that against the Anki source or a
  current export before relying on it.

## Mapping (one-way, lossy, shown in the preview)

| Ours                                                       | Anki                                                                                                                                                                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `qa`                                                       | Basic note: front = question, back = answer                                                                                                                                                                                |
| `fill_blanks` (`==x==` highlights)                         | Cloze note. **Decision:** all blanks `c1` (one Anki card, matches "the card is our unit") or `c1`, `c2`, … (one card per blank). Recommended: all `c1`                                                                     |
| `true_false`, `multi_select`, `order_items`, `match_pairs` | Basic note with the question plus options on the front and the solution on the back; flagged "degraded" in the preview. A custom note type is an option later, but Anki could not grade it                                 |
| `image_question`                                           | Basic note with the image; Anki's Image Occlusion note type is a possible later mapping ([B2](../to-do/B02-image-questions.md))                                                                                            |
| `media:<sha256>` images                                    | `<img src="<sha256>.<ext>">` plus the media map entries                                                                                                                                                                    |
| Folders and decks                                          | Deck names joined with `::`                                                                                                                                                                                                |
| `starred`                                                  | Anki tag `starred`                                                                                                                                                                                                         |
| Schedule and review logs                                   | **Off by default** ("content only"). Optional later: write `due`, `ivl` and the FSRS memory state (`s`, `d`) in the card's `data` field, and `revlog` rows. `stabilityFast` and our learning steps have no Anki equivalent |
| `deletions`, saved study settings, `origin` ids            | Not exported. `origin` becomes the Anki GUID (stable, so re-export updates instead of duplicating)                                                                                                                         |

HTML: our Markdown renders to HTML for Anki fields (sanitised, no remote images, KaTeX as `\( … \)`/`\[ … \]`, which Anki renders with MathJax).

## Slices

### A1 — Export one deck or everything as `.apkg` (L, P3)

- **Where:** `packages/core` for the pure mapping (notes, fields, GUIDs, media list) with golden tests; `apps/web/src/features/importExport/` for the writer and
  a **Export for Anki** action on the deck menu and in Settings; a preview that counts degraded cards.
- **Dependencies to add (ADR first):** a zip writer (for example `fflate`, MIT, a few KB) and a SQLite writer in WebAssembly (for example
  `sql.js`, MIT, hundreds of KB), both **lazy-loaded** so the main bundle and B11's `guard.bundle-size` stay put. The CSP in
  [index.html](../../apps/web/index.html) restricts only images, media and objects today; a future `script-src` must allow
  `'wasm-unsafe-eval'`.
- **Accept:** the file opens in a current Anki with the expected note, card and media counts; re-exporting after an edit and importing again updates
  the notes instead of duplicating; images display; degraded cards are listed before the file is written; no network.
- **Tests:** unit golden tests of the mapping; a test that opens the generated package with the same SQLite library and checks schema, counts and the media
  map; **native acceptance is yours**: import into a real Anki once and record the Anki version.

### A2 — Import a legacy `.apkg` (L, P3, only if wanted)

- **Where:** reuse the A1 libraries to read `collection.anki2`; map notes to `qa` and `fill_blanks` (`{{c1::…}}` → `==…==`), HTML → Markdown
  (shared with B4), media files by their numbered names, deck names to folders and decks.
- **Accept:** a deck exported from Anki with "Support older Anki versions" ticked imports with correct counts and images; GUID becomes `origin`, so
  re-import is idempotent; unsupported note types are listed and skipped, never guessed. Modern `.anki21b` (zstd plus protobuf) is **not** supported
  and the dialog says to tick the legacy option in Anki.
- **Open:** whether to import scheduling at all; the safe default is to import content only and start cards as new.

## Not in scope

`.colpkg`; AnkiConnect or any network sync; AnkiWeb; custom Anki note types and templates; round-tripping Anki scheduling back into this app.

## What was built

Dependencies are recorded in [ADR 0009](../../docs/adr/0009-anki-packages-fflate-sqljs.md): `fflate` and `sql.js`, both lazy-loaded.

- **A1 export:** `anki/writeApkg.ts` writes the legacy package (schema 11 `collection.anki2`, numbered media, a `media` map) with two fixed note types
  (`Basic (Julia Studyfox)`, `Cloze (Julia Studyfox)`), deck names joined with `::`, `starred` as the `marked` tag and the card id (or Gizmo id) as the
  note GUID, so exporting again updates notes. Highlights become `{{c1::…}}` on one number (the decision recorded above). Images are included.
- **A2 import:** `anki/readApkg.ts` reads `collection.anki21` (preferred) or `collection.anki2`; basic notes with two fields and cloze notes map to `qa` and
  `fill_blanks`; other note types are listed by name and skipped; the modern `.anki21b` is refused with the "Support older Anki versions" hint; the
  zip is checked against size and entry limits before inflating. Scheduling is not imported: every card starts as new.
- **Tests:** a hand-built Anki-style package (`apps/web/tests/ankiFixture.ts`, independent of the writer), a writer-then-reader round trip, and
  `e2e/import-formats.spec.ts`.

**Not done:** opening an exported package in a real Anki (yours; record the Anki version here), and the optional import of Anki scheduling.

## Progress log

| Slice | Status | Date       | PR / note                             |
| ----- | ------ | ---------- | ------------------------------------- |
| A1    | built  | 2026-11-30 | PR #27; native Anki acceptance open   |
| A2    | built  | 2026-11-30 | PR #27; content only, cards start new |
