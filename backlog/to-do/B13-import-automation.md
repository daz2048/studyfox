# B13 — Import automation: find new exports, load images, restore from a folder

**Status:** To do · **Priority:** P2 · **Size:** M · **Depends on:** [B12](../partially-done/B12-automatic-backups-and-restore-safety.md) S3 (linked folder, built in PR #47) for I1 and I2; I3 is independent · **Related:** [B4](../partially-done/B04-csv-tsv-import-and-export.md), [B12](../partially-done/B12-automatic-backups-and-restore-safety.md) S6 (restore from folder)

**Pick-up contract.** Same as [B12](../partially-done/B12-automatic-backups-and-restore-safety.md): read [AGENTS.md](../../AGENTS.md) and
[03-data-model.md](../../docs/03-data-model.md), one slice per PR, no commit or push without approval, `npm run verify` green. No `ExportBundle` or Dexie
change is expected.

## Goal

New content reaches the app with the fewest clicks and **no blind writes**: the app notices a new bundle or missing images in the linked
folder, shows what would change, and applies it only on your confirmation (images, which are content-addressed and hash-checked, load
silently). Re-running anything is harmless because import is already idempotent (`origin` ids and `bundleHash` in `importRuns`).

## Where we are (verified in code, 2026-11-30)

- Import is a manual file pick: Settings → Import bundle, then the dialog previews counts and offers merge or replace
  ([ImportDialog.tsx](../../apps/web/src/features/importExport/ImportDialog.tsx)). Merge is idempotent and respects deletions
  ([importBundle.ts](../../apps/web/src/features/importExport/importBundle.ts)).
- The Gizmo exporter writes `data/bundles/gizmo-export-<date>.json` and `data/media/<sha256>.<ext>`; nothing in the app looks there.
- Images load through Settings → **Load media folder…** (`showDirectoryPicker`, Chromium only:
  [mediaFolder.ts](../../apps/web/src/features/importExport/mediaFolder.ts), `pickDirectoryFiles` in
  [fileAccess.ts](../../apps/web/src/lib/fileAccess.ts)); where the picker is missing (Firefox, Safari) the button becomes **Load media files…**, a
  multi-file selection. Both hash-check each file against its name. `tableCounts` already reports `mediaMissingBlob`, and Settings shows how many
  images have no bytes yet, but nothing loads them on its own.
- **Gizmo scraping stays manual.** AGENTS.md: read-only, throttled, own decks, run at your discretion, stop on 429/403/captcha. Automating or
  scheduling the exporter is out of scope; this item only automates what happens _after_ a file exists on disk.

## Slices

### I1 — Inbox: notice new bundles in the linked folder (M, P2)

- **Where:** `features/importExport/inbox.ts` using the B12 S3 folder handle; a small "New data found" card on Settings and the home screen.
- **Behaviour:** on start-up and on demand, list `bundles/*.json` (not `*.report.json`) and `backups/*.json`; cache name, size and modified time in
  `settings` so unchanged files are not re-read; hash only new or changed files and compare with `importRuns.bundleHash`. Offer **Review and
  import** for each unseen one, opening the existing import dialog (merge by default, nothing overwritten, deletions respected).
- **Accept:** a Gizmo export dropped into `bundles/` appears once; importing it makes it disappear; re-scanning an already imported file shows
  nothing; a corrupt or truncated file is shown as unreadable with the reason, never imported; nothing is written without the confirm click.
- **Tests:** unit with an in-memory handle; Chromium e2e with the OPFS-backed fake picker from B12 S3 (drop file, see card, import, counts match).
- **Open:** an opt-in "merge new Gizmo exports automatically" setting (default off). Merge is safe and idempotent, but a silent import of third-party
  content deserves a human glance at least once; revisit after the first real rescue.

### I2 — Load missing images automatically (S–M, P2)

- **Where:** reuse and generalise `importMediaFiles` to read `media/<sha256>.<ext>` from the linked folder handle (shared with B12 S4 and S6).
- **Behaviour:** at start-up, if `mediaMissingBlob > 0` and the linked folder has `media/`, load every file whose name hash matches a media row that has
  no blob (hash-verified, same as today), then show "Loaded 212 images; 3 not found". No prompt: content-addressed and idempotent.
- **Accept:** after a text-only import of a Gizmo bundle, images appear without touching Settings; a renamed or damaged file is reported as
  mismatched and not stored; running it twice stores nothing new.
- **Tests:** unit for loaded, already-had, ignored and mismatched; extend the rescue-to-app e2e (B11 T6) with an image.

### I3 — Folder pick for browsers without the directory picker (S, P3, optional)

- **Where:** [SettingsPage.tsx](../../apps/web/src/features/settings/SettingsPage.tsx) and `pickDirectoryFiles` in
  [fileAccess.ts](../../apps/web/src/lib/fileAccess.ts): where `showDirectoryPicker` is missing, offer a hidden
  `<input type="file" webkitdirectory multiple>` next to **Load media files…**, so a whole `data/media` folder loads with one pick instead of
  selecting hundreds of files.
- **Accept:** the same hash checks and counts as the picker path; keyboard accessible; the label stays honest ("your browser will ask to upload
  the folder; nothing leaves your computer").
- **Tests:** jsdom unit with a fake `FileList`; WebKit and Firefox smoke through B11 `browser.cross`.

## Not in scope

Importing from a URL or any network source; scheduling the Gizmo exporter; auto-overwrite of local edits (`overwrite` stays a deliberate
choice in the dialog); `.apkg`, CSV and Anki text import ([B4](../partially-done/B04-csv-tsv-import-and-export.md), [B14](../partially-done/B14-anki-package-apkg.md)).

## Progress log

| Slice | Status | Date | PR / note |
| ----- | ------ | ---- | --------- |
| I1    | open   |      |           |
| I2    | open   |      |           |
| I3    | open   |      |           |
