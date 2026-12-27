# 03 — Data model

IDs are ULIDs for new local items (sortable, offline-safe); imported items keep a deterministic id derived from the Gizmo id.
Timestamps are epoch milliseconds.

## IndexedDB tables (Dexie)

```ts
folders      { id, parentId?, name, position, createdAt, updatedAt, origin? }                // idx: parentId
decks        { id, folderId?, title, description?, position?, archivedAt?, createdAt, updatedAt,
               origin?: { source:'gizmo', gizmoId, scrapedAt } }                              // idx: folderId, origin.gizmoId
cards        { id, deckId, type, position, content, starred, createdAt, updatedAt,
               origin?: { source:'gizmo', gizmoId } }                                         // idx: deckId, [deckId+position], origin.gizmoId, starred
schedule     { cardId (pk), due, state, stability, stabilityFast, difficulty, scheduledDays,
               learningStep, reps, lapses, lastReview }                                       // idx: due, state, [state+due]
reviewLogs   { id, cardId, deckId, rating(1-4), state, reviewedAt, due, scheduledDays,
               stability, difficulty, questionKind, correct, durationMs, hinted? }            // idx: cardId, reviewedAt, deckId
                                                                                              // questionKind: flashcard | typing | multiple_choice | true_false |
                                                                                              //   multi_select | order_items | match_pairs
media        { id (= sha256), mime, size, blob, sourceUrl? }                                  // images as Blobs
deletions    { kind: 'deck'|'card', id, gizmoId?, deletedAt }                                 // pk [kind+id]; Dexie version 2
mascots      { id (= media sha256), name, mime, width, height, animated, addedAt }            // uploaded home-page mascots; Dexie version 3
gemLedger    { id, at, kind: 'grant'|'purchase'|'use'|'chest', gems, item?, qty?, day?, cardId? } // idx: at, kind; Dexie version 4
settings     { key, value }                                                                   // study prefs and profile.name (also in backups), lastBackupAt, streak.seed, gems.enabled (local), ...
importRuns   { id, source, startedAt, bundleHash, counts }                                    // provenance and audit
notes        { id, deckId?, title, md, createdAt, updatedAt }                                 // Phase 2/3, only if the data shows usage
```

Imported Gizmo decks become a tree: a Gizmo deck with subdecks is a folder, and a deck with cards is a deck; one that has both is a
folder plus a deck with the same Gizmo id, which the app shows as that folder's own "Cards" list. Folders and decks share one order
inside their parent through `position`, taken from Gizmo's `child_decks` order, so the app lists subdecks exactly as Gizmo does
(empty subdecks included). Decks without a `position` (created here) follow, by title. A merge import keeps the `position` of
already-imported Gizmo folders and decks current, since the app never edits it. My decks (and the Home page) list only the top level of
this tree, like Gizmo: one card per top-level deck or folder that counts everything inside it. Subdecks are listed on their parent's page,
where a deck is also edited, archived, renamed or deleted; archived decks have their own list on My decks.

`schedule` is the flat, JSON-friendly state of the FSRS scheduler (see [04-study-engine.md](04-study-engine.md)).

Study history stores nothing of its own: sessions, trouble cards, the year calendar and insights are derived from `reviewLogs` when they are
shown (read through the `reviewedAt` and `cardId` indexes; see [04-study-engine.md](04-study-engine.md#history)).

Deleting a deck or card removes it and its `schedule` rows but **keeps its `reviewLogs`**, so the streak, heatmap and retention keep those
days, and records a `deletions` row. A merge import then leaves out anything matching a deletion (by Gizmo id, or by id for local items),
including every card of a deleted deck; the import dialog says how many and offers "Bring back what I deleted", which restores them under
their old ids so the kept history lines up again and removes the deletion rows. Their schedule comes from the file.

## Card content (zod discriminated union in `packages/core/src/schema/card.ts`)

`Rich = { md: string }`: Markdown with `==highlight==` spans (the quizzable words), `$…$` / `$$…$$` LaTeX, and images as
`![alt](media:<sha256>)`. Highlights map 1-to-1 to Anki cloze (`{{c1::…}}`) for later export.

Highlight markers follow Markdown-emphasis flanking rules: no whitespace just inside the `==` markers, so a stray `a == b`
is not a highlight.

| `type`           | payload                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `qa`             | `{ question: Rich, answer?: Rich }` (the answer holds the highlights)                          |
| `multi_select`   | `{ question: Rich, options: { text: Rich, correct: boolean }[] }`                              |
| `fill_blanks`    | `{ text: Rich }` (highlights are the blanks)                                                   |
| `order_items`    | `{ prompt: Rich, items: Rich[] }` (stored in correct order, shuffled at quiz time)             |
| `match_pairs`    | `{ prompt?: Rich, pairs: { left: Rich, right: Rich }[] }`                                      |
| `true_false`     | `{ statement: Rich, answer: boolean }`                                                         |
| `image_question` | `{ mediaId, caption?: Rich, labels: { id, x, y, w, h, text }[] }` (normalised 0–1 coordinates) |

> The exact mapping from Gizmo's real payload is finalised after recon (ADR 0003). The normaliser maps whatever Gizmo returns to
> `Rich`; anything unmappable is listed in the report and kept in `data/raw/`, never silently dropped.

## `ExportBundle v8` (the contract between exporter and app)

```jsonc
{
  "schema": "daz-gizmo/bundle",
  "version": 7,
  "exportedAt": 1764417600000,
  "source": "gizmo", // or "app-backup"
  "folders": [],
  "decks": [],
  "cards": [],
  "media": [], // { id: sha256, mime, size, sourceUrl?, dataBase64? }  (blobs optional)
  "schedule": [],
  "reviewLogs": [], // optional; empty when Gizmo progress is not obtainable
  "deletions": [], // { kind: "deck" | "card", id, gizmoId?, deletedAt }; empty in Gizmo exports
  "mascots": [], // { id: sha256, name, mime, width, height, animated, addedAt }; bytes in media[]; backups only
  "gemLedger": [], // { id, at, kind, gems, item?, qty?, day?, cardId? }; backups only
  "settings": {
    "study": { "newPerDay": 20, "questionMode": "flashcard", "desiredRetention": 0.9 },
    "appearance": { "mascot": "builtin:owl" }, // or "upload:<sha256>"
    "profile": { "name": "Anna" }, // the name the app greets you by
  }, // optional, backups only
}
```

Validated by the same zod schema on both sides (`parseBundle`) plus `checkBundleIntegrity` (duplicate ids, orphan cards/schedules,
missing media). The app's own backup uses the identical shape, so **scrape-import and backup-restore share one code path**.

Gizmo rescue also has a separate lossless source archive in `imports_gizmo_ai`. Its manifest points to
content-addressed deck/card/material JSON and media objects. `ExportBundle` is generated from that
archive and remains the only app import format; the archive does not add Dexie tables or change this
schema.

`deletions` lets a review log point at a card that is no longer listed: the history of a deleted card stays valid. An item listed in both
the bundle and its `deletions` is an integrity error. A restore (replace) takes the bundle's deletions as they are; a merge adds the ones
not known here, except any that would contradict a deck or card still live here.

`settings.study` holds only the study preferences the user has explicitly saved (never install-local rows such as `lastBackupAt`), and
is left out when none were saved. A **restore** (replace) writes the keys present, coerced to valid values; a merge import leaves local
preferences alone, and a bundle without `settings` (such as a Gizmo export) changes none.

`mascots` lists the user's uploaded home-page mascots. Their image bytes are always embedded (`dataBase64`) in a backup, even when card
images are not, since nothing else could bring them back. Any import adds mascots that are not here yet; only a restore also applies
`settings.appearance.mascot`, and only when that mascot exists after the restore. Deleting a mascot keeps its `media` row if a card
shows the same picture.

`settings.profile.name` is the name set in Settings (the `profile.name` row). Only a restore applies it, cleaned the same way as when it is
typed (no control or text-direction characters, at most 40 characters); a merge keeps the local name.

`gemLedger` stores grants, purchases, used hints, streak freezes and repairs, and chest results; earned gems are recomputed from
`reviewLogs`, so backups never carry a balance that could drift. A restore replaces the ledger; a merge adds only entries with new ids,
so importing the same backup twice never grants value twice. Older backups restore with an empty ledger and receive the one-time starting
grant on next start. `reviewLogs[].hinted` records an answer given after a hint.

Appearance is **not** in the bundle. Light/dark (`julia-studyfox.theme`), palettes, background, scenery and the live-weather switch
(`julia-studyfox.appearance`), and the chosen place with the last weather answer (`julia-studyfox.weather`) are device preferences in `localStorage`: they are
needed before the first paint, a restore must not change how this device looks, and a place must never be written into backups that are committed to git.

Version history (a change to the contract needs a bump and a migration in `parseBundle`):

| Version | Change                                                                                                                                                |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | First release                                                                                                                                         |
| 2       | `reviewLogs[].questionKind` also allows `true_false`, `multi_select`, `order_items`, `match_pairs`. v1 bundles are upgraded on parse; no data changes |
| 3       | Optional `settings.study` section so a restore brings back the study preferences. v1 and v2 bundles are upgraded on parse; no data changes            |
| 4       | `deletions` section; review logs of a deleted card are valid. v1 to v3 bundles are upgraded on parse (`deletions` defaults to empty)                  |
| 5       | `mascots` section and `settings.appearance.mascot`. Every mascot must be listed in `media`. v1 to v4 bundles are upgraded on parse (`mascots` empty)  |
| 6       | Optional `decks[].position`, so folders and decks share Gizmo's order inside their parent. v1 to v5 bundles are upgraded on parse; no data changes    |
| 7       | `gemLedger` section and optional `reviewLogs[].hinted`. v1 to v6 bundles are upgraded on parse (`gemLedger` empty)                                    |
| 8       | Optional `settings.profile.name`. v1 to v7 bundles are upgraded on parse; no data changes                                                             |

Files written before a bump (v1 to v7 backups and exports) stay importable. Everything written now is v8, so an older build of the app
cannot read a new backup.

## Backup manifest (`julia-studyfox/backup-manifest` v1)

A backup set is a bundle plus a `<name>.manifest.json` sidecar. The manifest is written only after the bundle is read back, hashed,
parsed and integrity-checked. A set without a valid manifest is not considered recoverable. This is separate from the `ExportBundle`
contract and Dexie schema ([ADR 0011](adr/0011-backup-and-interchange-formats.md)).

The manifest records the schema, format version, exported timestamp, bundle SHA-256, bundle size, source, and the backup set's location
kind. A set sink that retains whole sets keeps retained generations; downloaded and save-dialog exports keep the bundle/sidecar behavior
described by their sink. PR 32 implements the core and manual sink behavior. Safety copies are sets written to a private OPFS directory
(`safety-copies`, images included) before a replace-restore or Delete all data, with reason `pre-restore` or `pre-delete`; the newest 3 are kept
and they never touch `lastBackupAt` or the verified-backup evidence, because "Clear site data" empties OPFS too.

In Chrome and Edge the user can link a **backup folder**. A manual backup then writes a set into `<folder>/backups/` (choose the project's `data/` and it
matches [data/README.md](../data/README.md)) and reads it back before the manifest is written. The folder handle is the `settings` row `backup.folder`
(Chromium stores file handles in IndexedDB); like the other `backup.*` rows it is install-local and never exported, so it cannot come back from a backup
file. Delete all data keeps `backup.folder` and `backup.installId` and clears every other setting. The browser asks for write permission again after a
restart; until it is granted, nothing is written and the app shows a Reconnect banner. Safety copies do not go to the linked folder.

With a linked folder the images of a set are files too. Each image the library holds is written once as `<folder>/media/<sha256>.<ext>` (the names the
exporter gives `data/media/`; the extension comes from the image type, `.bin` when unknown) **before** the bundle, so a set never points at an image that
is not there. A file counts as already there when it has the expected size, so a second backup writes none; every file written is read back and hashed
before it counts. The manifest's optional `media` block holds `referenced` (images the bundle lists), `inFolder` and `missing` (ids whose bytes this browser
does not hold, or holds damaged, so they have no file). A backup with missing images still succeeds and says so. An earlier set with the same text but a
different `media` block is not "unchanged", so a set is written again when image bytes arrive later. The bundle stays text only; "Include images" embeds
them in an exported file (Export backup) instead.

A **replace** restore brings back the images the library then lacks from the linked folder's `media/` when permission is already granted, and Settings →
Import has **Load images from backup folder** (it may ask for permission again). Each file is checked against the hash in its name; images the folder does
not have, and files whose contents do not match their name, are counted and listed, never skipped silently.

**Automatic backups** (`backup.auto`, an install-local `settings` row `{ enabled, interval: 'hour' | 'day' | 'week' }`, default on and daily, kept by Delete all data)
write `auto` sets into the linked folder while the app is open: shortly after it opens, every 15 minutes while the tab is visible, after a study session, and when
the tab is hidden. They never ask for permission and never write an empty library. A backup is due when the newest set (or the last "nothing changed" check,
`backup.lastCheckedAt`) is at least one interval old and something changed here since, or a finished session came more than five minutes after the last backup.
Failures back off 1, 5 and 30 minutes, then stop until a backup works, the folder is linked again or the app reopens; the reason is in `backup.lastError` and shown
in the banner. Retention keeps the newest 5 `auto` sets plus one per day for 7 days, per week for 4 weeks and per month for 12 months, and never prunes manual sets
or other profiles' sets.

## Importing from other formats

CSV/TSV, Anki "Notes in Plain Text", pasted lines and Anki `.apkg` packages are **not** new bundle sources. Each is converted in the browser to an
in-memory `ExportBundle` (content only: no schedules, so every card starts as new) and goes through `validateBundle`, the import preview and
`importBundle`, so merge, overwrite, "deleted here" handling, images and the import-run record all work as for a bundle. The run's `source` is `text` or
`anki-apkg`. Nothing in the schema or Dexie changed.

- **Ids and re-import.** Foreign items have no `origin` (it only allows `gizmo`), so ids are deterministic instead (`importId` in
  `packages/core/src/importing/ids.ts`): a card from an Anki GUID (or a `guid` column) gets `hash(guid)`, any other card
  `hash(deck path, question text)` plus its repeat number, and decks and folders `hash(path)`. Importing the same file again matches by id and
  leaves everything alone; **Overwrite** updates; cards deleted here stay deleted. Editing a question text in the file creates a new card unless a GUID is present.
- **Decks.** `A::B::C` becomes folders `A` and `B` with deck `C`; a path that is both a folder and holds cards gets a deck of the same name inside the folder.
  Rows without a deck go to the file name, or the name typed in the dialog.
- **Mapping.** Basic notes (two fields, or Front and Back) become `qa`; cloze notes become `fill_blanks` with every `{{cN::x::hint}}` as one `==x==`
  highlight (nested clozes keep the outer one, hints are dropped and counted); Anki's `marked` tag becomes `starred`. HTML fields become Markdown by a
  tokenizer that never emits HTML (scripts, handlers and unknown tags are dropped; MathJax `\(…\)` becomes `$…$`; sounds and unavailable images are dropped
  and counted). Other note types are skipped and listed by name, never guessed; the modern `.anki21b` package is refused.
- **Export** (`planAnkiExport` in `packages/core/src/importing/export.ts`) is the reverse: `qa` and `fill_blanks` map cleanly (highlights become
  `{{c1::…}}`, all on one number, so the card stays the unit); true/false, multi-select, order, match and image questions leave as Basic notes of their
  question and solution and are counted in the preview; `starred` becomes `marked`; the card id (or Gizmo id) is the note GUID. Schedules, history and
  deletions are never exported; it is interchange, not a backup.
