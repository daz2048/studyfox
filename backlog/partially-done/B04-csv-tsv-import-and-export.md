# B4 — CSV/TSV import (Quizlet/Anki text) and CSV export

**Status:** Partially done (built in PR #27, awaiting your check in a real Anki and a decision on the open item) · **Priority:** P2 · **Size:** M · **Depends on:** none · **Related:** [B14](B14-anki-package-apkg.md), [B12](B12-automatic-backups-and-restore-safety.md), [B3](../to-do/B03-print-pdf.md)

This is the cheap, no-dependency Anki bridge. It is **interchange, not backup**: the native `ExportBundle` JSON stays the only format that
restores everything (decision and reasons: [B12](B12-automatic-backups-and-restore-safety.md#decision-which-formats)).

- **Gizmo:** "How do I import from Quizlet?" (15647629). Gizmo's import takes a Quizlet **URL**, which needs a server and is out of scope.
  The browser-only equivalent is Quizlet's text export or an Anki "notes as text" export.
- **Where:** a parser in `packages/core` (candidate to share with
  [csv.ts](../../tools/gizmo-export/src/normalize/csv.ts)), a new tab in
  [ImportDialog.tsx](../../apps/web/src/features/importExport/ImportDialog.tsx), a writer next to
  [backup.ts](../../apps/web/src/features/importExport/backup.ts). `.apkg` (zip plus SQLite) is [B14](B14-anki-package-apkg.md).
- **Accept:** configurable separators, header detection, preview before committing, idempotent re-import (via `origin`), HTML fields
  converted to Markdown and sanitised, and an export that round-trips with the import.
- **Open:** Gizmo highlights key words automatically on import. The simplest equivalent is to highlight the whole answer when it is
  short; anything smarter needs AI ([B9](../to-do/B09-optional-ai-byok.md)).

## Anki text format notes (checked against the Anki manual, 2026-11-30)

Source: Anki manual, "Text Files" and "Exporting". Re-check before building; Anki changes.

- **Import file:** UTF-8 plain text, fields separated by tab, comma, semicolon and so on; quotes escape separators and newlines. Anki
  2.1.54+ reads `#key:value` header lines at the top: `separator`, `html`, `tags`, `columns`, `notetype`, `deck`, `notetype column`,
  `deck column`, `tags column`, `guid column`.
- **Writer should emit headers** (`#separator:tab`, `#html:true`, `#deck column:` and `#tags column:` when used) so Anki maps the file with
  no manual clicks.
- **Duplicates:** Anki uses the first field (or a GUID column) to decide whether a note already exists. Put a stable id in a `guid column`,
  or two cards with the same front text will collide on re-import.
- **Cloze:** our `==highlight==` spans map to `{{c1::…}}`. One decision to record: all blanks of a card as `c1` (one Anki card, matches
  "the card is our unit of scheduling") versus `c1`, `c2`, … (one Anki card per blank, closer to progressive blanking but it changes what
  gets scheduled).
- **Media:** Anki text import refers to files in its media folder by name; the text file carries no images. The exporter can write
  `<sha256>.<ext>` files next to it and say they must be copied into Anki's `collection.media`.
- **Lossy by design:** schedules and review history are not in text files; only Q&A and cloze-shaped cards map cleanly. The other native
  types (true/false, multi-select, order, match, image questions) export as plain Basic notes of their question plus answer text, flagged
  in the preview so nothing is silently degraded.

## What was built

Import and export share one flow: a converter turns the file into an in-memory `ExportBundle` (content only, no schedules), which goes through the
existing validation, preview and merge import. No `ExportBundle` or Dexie change; see [ADR 0009](../../docs/adr/0009-anki-packages-fflate-sqljs.md) for the
package side and [03-data-model.md](../../docs/03-data-model.md#importing-from-other-formats) for ids and mapping.

- **Import:** Settings → Import file and the Home **File** button accept `.json`, `.csv`, `.tsv`, `.txt` and `.apkg`; Home **Paste** takes pasted lines.
  The file kind is read from its first bytes, not its name. The dialog detects the separator, header row and columns (all overridable), reads Anki
  `#` headers, converts HTML to Markdown, turns `{{c1::…}}` into one highlighted fill-in card, previews the first cards and lists what it left out.
  Cards start as new. Ids derive from the Anki GUID (or deck and question text), so importing a file again is a no-op and "Overwrite" updates.
- **Export:** Settings → Export for other apps, and **Export…** on every deck and folder page: Anki package, Anki text or CSV, with a preview that counts
  degraded cards (true/false, multi-select, order, match and image questions leave as plain Basic notes) and images.
- **Code:** `packages/core/src/importing/` (pure), `apps/web/src/features/importExport/` (dialogs, `exportFile.ts`, `anki/`), `apps/web/src/lib/ankiHtml.ts`.
- **Tests:** `packages/core/tests/importing.test.ts`, `export.test.ts`; `apps/web/tests/importFormats.test.ts`, `exportFormats.test.ts`; `e2e/import-formats.spec.ts`.

## Still open

- **Quizlet URL import** stays out of scope (needs a server). Quizlet text exports and pasted lines work.
- **Short-answer highlighting** (the Open item above) is not done: imported answers are not highlighted.
- **Native acceptance is yours:** import an exported `.txt` and `.csv` into a current Anki and record its version here.

## Progress log

| Slice                                | Status | Date       | PR / note |
| ------------------------------------ | ------ | ---------- | --------- |
| Core parsers, HTML and cloze mapping | built  | 2026-11-30 | PR #27    |
| Text import UI, Paste dialog         | built  | 2026-11-30 | PR #27    |
| Export: Anki text and CSV            | built  | 2026-11-30 | PR #27    |
