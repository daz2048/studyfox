# B12 — Automatic backups and restore safety

**Status:** Partially done (S1 in PR #32, S2 in PR #46, S3 in PR #47, S4 in PR #49, S5 in PR #51; S6–S8 open) · **Priority:** P1 · **Size:** L (eight slices, S1–S8) · **Depends on:** none to start; slices S3 onwards get their browser specs on the [B11](../done/B11-test-tiers-and-full-smoke-gate.md) T5 harness, but can ship with unit tests first · **Related:** [B13](../to-do/B13-import-automation.md), [B4](../partially-done/B04-csv-tsv-import-and-export.md), [B3](../to-do/B03-print-pdf.md), [B14](../partially-done/B14-anki-package-apkg.md), [B5](../done/B05-data-integrity-gaps.md)

**Pick-up contract.** Read this file, [AGENTS.md](../../AGENTS.md) and [03-data-model.md](../../docs/03-data-model.md). Check the branch and worktree and keep unrelated
changes. Take the lowest open slice in the [progress log](#progress-log) whose dependencies are done; one slice per PR. Never commit or push without
explicit approval. Run `npm run verify` before calling a slice done. Slices S1–S6 need **no** `ExportBundle` bump and **no** Dexie `version(n)`;
if you find you need one, stop and say so (AGENTS.md rules apply).

## Goal

After the Gizmo rescue this app holds the only copy of your cards and your review history, in one browser profile. Today a backup only happens
if you remember to make one. Make backups **automatic, verified, rotated and quick to restore**, and make every destructive action
undoable, so that clearing site data, a bad restore or a bug costs you at most a day of reviews.

Also answers: _"do we only use the Anki format, or others too?"_ See [Decision: which formats](#decision-which-formats).

## Where we are (verified in code, 2026-11-30)

- **Manual only (until S3, which added a linked folder).** Settings → Export backup and the banner call `createBackup` in
  [backup.ts](../../apps/web/src/features/importExport/backup.ts), which saves through `saveTextFile` in
  [fileAccess.ts](../../apps/web/src/lib/fileAccess.ts): a fresh `showSaveFilePicker` every time (Chromium) or a plain download (Firefox, Safari).
  Nothing is remembered between backups.
- **`lastBackupAt` is a claim, not evidence.** It is written as soon as the picker "saved" or the browser "downloaded"; the file is never read
  back, and a download can be blocked or land anywhere. The banner (`BACKUP_STALE_DAYS = 7`,
  [BackupBanner.tsx](../../apps/web/src/features/importExport/BackupBanner.tsx)) trusts it.
- **Good already:** the bundle is built in one read transaction, self-validated with `parseBundle` and `checkBundleIntegrity` before writing, and
  serialised one record per line so it diffs well in git. Restore (replace mode) is a single Dexie transaction, so a failed restore leaves the
  database untouched ([importBundle.ts](../../apps/web/src/features/importExport/importBundle.ts)).
- **Images are not in the default backup.** They are IndexedDB Blobs; `includeMedia` embeds base64 (off by default). A restore therefore brings
  back cards with image placeholders unless `data/media/` is loaded separately through
  [mediaFolder.ts](../../apps/web/src/features/importExport/mediaFolder.ts) (hash-checked, but a manual pick: a folder in Chromium, a multi-file
  selection elsewhere). No backup path wrote image files until S4, which saves them to the linked folder's `media/` subfolder.
- **Destructive paths had no safety copy (fixed by S2).** Restore → Replace wipes first; Settings → Delete all data (`deleteAllData` in
  [counts.ts](../../apps/web/src/db/repositories/counts.ts)) clears every table including settings. The dialogs say "make sure you have a backup".
- **No retention, no change detection, no tab coordination.** Every backup is a new timestamped file you manage; two identical backups are
  written twice; two tabs could back up at once.
- **No Node-side check** of the backup files. B11's planned `guard.data-valid` would validate tracked ones, nothing prunes or reports age.

## What `daz-dariamin` does (reviewed 2026-11-30)

`daz-dariamin` has no user-data backup (it manages enforcement state), but its recovery code is the best local model for _how_ to make
backup and restore trustworthy. Paths are in `/Users/panasid/git/daz-dariamin`.

| Dariamin practice                                                                                                                                     | Where                                                                                   | What we take                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Atomic writes:** temp file in the same directory, fsync, rename, fsync the directory (`atomic`)                                                     | `scripts/mac/bin/recovery_state.py:176`                                                 | Never write a half file under its final name. In the browser, `createWritable()` commits on `close()`; we add read-back verification and a manifest written last |
| **Manifest with a digest per artifact**, schema version, generation, `status: complete` written last; restore re-verifies every digest first          | `recovery_state.py:378` (`digest_record`), `:418` (`verify_record`), `:718` (`capture`) | Sidecar manifest with the bundle sha256 and counts; a set without a manifest does not exist; restore refuses a file whose hash differs                           |
| **Capture is a transaction:** remember previous files and manifest, roll back on any error                                                            | `recovery_state.py:718-790`                                                             | The last good set is never touched until the new one is written **and** verified                                                                                 |
| **Prune only after success** (`prune_policies` runs after a good capture)                                                                             | `recovery_state.py:698`                                                                 | Retention runs last and never removes the newest verified set                                                                                                    |
| **Restore also rolls back:** previous bytes are kept and re-applied if the restore fails verification (`restore_static`)                              | `recovery_state.py:890-950`                                                             | A safety snapshot before every replace-restore, with an undo                                                                                                     |
| **Installer keeps the previous files until the new job is verified**, then discards; on rollback failure it keeps the backup path for manual recovery | `bootstrap/mac/README.md` ("For an update, the installer stops…")                       | Safety copies stay until you drop them or they age out (last 3)                                                                                                  |
| **Verified evidence, not cached status.** The 2026-10-18 incident: status said "enforcing" from a cached `APPLIED=1` while the firewall was off       | `docs/macos-reboot-restoration-plan.md` ("Incident and Evidence")                       | Track _attempted_, _verified written_ and _restore-tested_ separately; the banner trusts only verified; an unverifiable download is labelled as such             |
| **Versioned state, unsupported versions rejected explicitly**                                                                                         | same plan, "Authoritative Desired State"                                                | Manifest `version`; a backup from a newer app is listed as "made by a newer app" instead of failing mid-restore                                                  |
| **Read-only `--check` before any change; dry-run first**                                                                                              | `bootstrap/mac/README.md` (`--check`)                                                   | `backup:check` is read-only; pruning needs `--apply`                                                                                                             |
| **Quiet testing: tests never touch the real thing**                                                                                                   | repo instructions                                                                       | No test or CLI run writes to the real `data/` or to your real backup folder. (This app has no sound or windows, so the audio rules do not apply.)                |

Not adopted: root daemons, launchd scheduling and PF-style privileged recovery. Out of proportion for a browser app, and AGENTS.md forbids
anything automatic that commits or pushes.

## What the Minecraft game does (reviewed 2026-11-30)

The Minecraft game **does** have user-data backup and restore, and it is the closer model than dariamin: a browser-only game that keeps worlds in
IndexedDB and moves them as files. Two places, both owned by you:

- **`gry-darka` (browser game, release 0.5.1):** `/Users/panasid/git/gry-darka/minecraft/0.5.1/backups.js` (129 lines, export and import),
  `saves.js` (760 lines, IndexedDB store), tests in `tests/backups.test.js` and `tests/saves.test.js`, and the "Kopie zapasowe / World backups"
  section of its `README.md`. World backups landed in PR #20 (0.3) and carried through 0.4, 0.5 and 0.5.1.
- **`tools` (server worlds):** [Minecraft backup script](https://github.com/daz2048/tools/blob/main/infra/minecraft/scripts/backup.sh) (Bash `tar.gz` of a server world, keep the newest N).

What it does well, and what it does not:

| Minecraft practice                                                                                                                                                                                                                | Verdict for us                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Envelope with a SHA-256 over the canonical payload** (`format`, `version`, `exportedAt`, `snapshot`, `checksum`); import recomputes it and refuses a mismatch (`backup-checksum`)                                               | **Borrow the idea.** We put the hash in the sidecar manifest (no `ExportBundle` bump). A bundle-embedded checksum would need v5; see open decision 10                         |
| **Whitelist of known fields** (`snapshotFields`) before hashing and restoring; unknown JSON fields are ignored                                                                                                                    | We already get this from zod (`parseBundle`); do not make the bundle schema strict, so older files keep importing                                                             |
| **Distinct error codes** (`backup-size`, `backup-invalid`, `backup-incompatible`, `backup-checksum`, `backup-crypto`) so the UI says which thing went wrong                                                                       | **Borrow.** A `BackupError` with a `code` in S1; the dialog and banner map codes to plain sentences                                                                           |
| **Size cap checked before reading the file** (8 MiB, with a test that `text()` is never called on an oversized file)                                                                                                              | **Borrow.** Our `readBundleFile` reads any size; add a cap (suggest 512 MiB when images are embedded) before `file.text()`                                                    |
| **Strict, canonical Base64** (length and re-encode must match) before decoding                                                                                                                                                    | Our `decodeMedia` already refuses bad Base64 and checks each image's sha-256 against its id; add a canonical re-encode test only if cheap                                     |
| **Never overwrite on import:** a backup always becomes a new world with a new id; world limit (10) enforced                                                                                                                       | Principle adopted differently: merge is our default and replace is gated behind a safety snapshot (S2), because one library cannot hold two copies of itself                  |
| **Export saves first, and aborts if the save fails** instead of downloading an older state                                                                                                                                        | **Borrow** for S5: flush pending study writes (the review in progress) before building a set; a failed flush blocks the backup rather than backing up stale data              |
| **`previous:<id>` recovery generation in the same transaction**, optimistic concurrency by `revision` (`SaveConflictError`), load status `current / recovery / corrupt / empty`, corrupt records never overwritten without a flag | Same idea as our safety snapshots (S2) and Web Locks (S5). **Its own README says** an IndexedDB recovery copy "is not an independent backup", so we keep S2 outside IndexedDB |
| **Reads the persistence state** (`navigator.storage.persisted()` → "persistent" / "evictable") and shows it with the data size                                                                                                    | We have `getPersistenceStatus` and `storageEstimate` in [persist.ts](../../apps/web/src/db/persist.ts); show them next to the backup status                                   |
| **Per-release storage isolation** and a migration that opens the legacy database read-only (`onupgradeneeded` aborts) so it can never create or alter it                                                                          | Relevant to the restore drill: the throwaway database must be opened by name and never touch `julia-studyfox`; reuse the "abort on upgrade" trick for read-only opens         |
| **Filename sanitising** (`backupFileName`: NFKD, only `[A-Za-z0-9_-]`, 40 chars, never a path; test with `../My / world:?`)                                                                                                       | **Borrow** if a file name ever includes a deck or folder name (S8 Markdown mirror, B4 CSV, B14 `.apkg`)                                                                       |
| **Honest scope in the docs:** what is and is not in a backup, typical size (5.33 MiB), and "SHA-256 detects accidental damage, not who created the file"                                                                          | **Borrow the wording** for the Settings help text and [03-data-model.md](../../docs/03-data-model.md)                                                                         |
| **Manual only:** export is a button, import is a file pick; no folder, no schedule, no rotation, no verified read-back, no restore drill                                                                                          | Same gap we have today; this is exactly what B12 adds                                                                                                                         |

**[Minecraft backup script in `tools`](https://github.com/daz2048/tools/blob/main/infra/minecraft/scripts/backup.sh).** A timestamped `tar.gz` per world, a `_latest` symlink, keep the newest N (default 5) per world by mtime,
rotation only after a successful archive, a log file, `NO_COLOR`, `--keep`. Missing, and called out in its own README: no consistency with the running
server, no verification of the archive (`tar -tzf` or a checksum), no restore command ("test restoration separately"), fixed paths. Reading it,
`((success_count++))` under `set -e` looks like it would stop `--all` after the first success (a post-increment from 0 returns status 1); not run,
so treat that as unconfirmed. **Do not copy it.** Take only the shape: prune after success, a keep-N flag, `NO_COLOR`, a log.

**Can we borrow code?** Not by importing across repositories: different language (browser JavaScript against our strict TypeScript and zod), a different
package, and every release there is a frozen copy. Both repos are yours, so there is no licence question. **Port, do not link:** about 60 lines to
TypeScript in S1 (the sha-256 helper, the `code`d error class, the size cap, `backupFileName`) with the test cases from `backups.test.js` as our
negative tests: tampered bytes, tampered metadata, wrong checksum, oversized file that must never be read, unreadable file. The world-specific code
(`snapshotFields`, `decodeBytes`, `saves.js`) does not transfer; Dexie and `fake-indexeddb` already replace the hand-written IndexedDB layer and its fake.

## Decision: which formats

Recorded as [ADR 0011](../../docs/adr/0011-backup-and-interchange-formats.md) (proposed).

**Native `ExportBundle` JSON is the backup format. Anki is an interchange format, not the backup.** Keep several formats, each with one job.

| Format                                                           | Job                                                      | Lossless?                                                                     | Item                                                     |
| ---------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------- |
| `ExportBundle` JSON (v4 today) plus `manifest.json` sidecar      | **Backup, restore, migration** (the contract)            | Yes: schedules, review logs, deletions, settings, every card type, origin ids | this item                                                |
| Content-addressed images `media/<sha256>.<ext>`                  | Image half of a backup set                               | Yes (hash-verified)                                                           | this item (S4)                                           |
| Anki plain text (tab-separated with `#` headers) and Quizlet CSV | **Interchange**, in and out                              | No: Q&A and cloze only, no schedule                                           | [B4](../partially-done/B04-csv-tsv-import-and-export.md) |
| Anki `.apkg`                                                     | **Exit ramp** (and later import)                         | No: lossy mapping, see below                                                  | [B14](../partially-done/B14-anki-package-apkg.md)        |
| Print / PDF                                                      | Human-readable copy                                      | No (read-only)                                                                | [B3](../to-do/B03-print-pdf.md)                          |
| Markdown mirror `readable/<deck>.md`                             | Cold-storage copy that needs no software                 | No (read-only)                                                                | this item (S8, optional)                                 |
| Anki `.colpkg`                                                   | Not planned: importing one _replaces_ an Anki collection | n/a                                                                           | none                                                     |

**Why Anki cannot be the backup format**

1. **Different unit of scheduling.** Ours is the card, with blanks chosen per review by progressive blanking
   ([04-study-engine.md](../../docs/04-study-engine.md)). Anki makes one card per cloze number (`c1`, `c2`, …); there is no equivalent of
   progressive blanking, so schedule mapping is approximate.
2. **No native home for five of our seven types.** True/false, multi-select, order, match and image-question cards have no Anki note type;
   they would become custom note types that Anki cannot grade, or degrade to Basic.
3. **Our history is richer.** `reviewLogs` carry `questionKind`, `correct` and `durationMs`; there are no equivalents for `deletions`,
   `origin` ids (idempotent import), folders or saved study settings.
4. **Weight and drift.** A writer needs a zip library and SQLite (WASM, hundreds of KB) and tracks Anki's schema, which changes between
   versions. A backup must restore with this app forever through our own version-bump-plus-migration contract; we do not control Anki's.

**Why still support Anki.** (a) An exit ramp if this app is ever abandoned; (b) decks you already have in Anki or Quizlet come in;
(c) Anki can show your cards on a phone. So: Anki plain text first (cheap, B4), `.apkg` export later (B14), never as the only copy.

**3-2-1 for this app:** (1) live IndexedDB, (2) the linked backup folder on disk, (3) one off-machine copy: a git remote for the text files (your
commit, your push) and your normal machine backup for `data/media/`. The app writes copy 2; you own copy 3.

## Design

### Backup set and folder layout

A **set** is one bundle file, its manifest, and the images it references. Point the linked folder at the repo's `data/` directory and the
layout matches [data/README.md](../../data/README.md) exactly:

```text
<linked folder>/
  backups/julia-studyfox-backup-20261130-0900.json            ExportBundle v4 (text only, git-tracked)
  backups/julia-studyfox-backup-20261130-0900.manifest.json   sidecar, written last (the commit marker)
  media/<sha256>.<ext>                                   images, content-addressed, incremental, gitignored
  readable/<deck>.md                                     optional mirror (S8)
```

Any other folder gets the same `backups/` and `media/` subfolders created inside it. Safety copies are separate and live outside it
([Safety snapshots](#safety-snapshots)). If two files would share a minute stamp, the second gets `-2`.

### Manifest (`julia-studyfox/backup-manifest`, version 1)

A zod schema in `packages/core/src/schema/` with tests. Sidecar rather than a bundle field, so **no `ExportBundle` bump**. It holds no card
text, no URLs and no tokens.

```json
{
  "schema": "julia-studyfox/backup-manifest",
  "version": 1,
  "installId": "<random id kept in settings, so two profiles never prune each other>",
  "createdAt": 1796000000000,
  "reason": "auto",
  "appVersion": "0.1.0",
  "bundle": {
    "file": "julia-studyfox-backup-20261130-0900.json",
    "bytes": 1843201,
    "sha256": "…",
    "bundleVersion": 4
  },
  "contentHash": "<hash of the bundle without exportedAt; equal hash means nothing changed>",
  "counts": {
    "folders": 3,
    "decks": 12,
    "cards": 2214,
    "schedule": 2214,
    "reviewLogs": 9120,
    "media": 340,
    "deletions": 2
  },
  "media": { "referenced": 340, "inFolder": 340, "missing": [] },
  "verified": { "at": 1796000001200, "readBack": true, "parsed": true, "integrity": true }
}
```

`reason` is `auto`, `manual`, `pre-restore` or `pre-delete`. Ordering uses `createdAt`, never the file name.

### Write procedure

```mermaid
flowchart TD
  A["Trigger: start-up, after a session, tab hidden, interval, or Back up now"] --> L{"Single-flight lock held?"}
  L -- "no (another tab)" --> Z["Stop"]
  L -- yes --> B["Read all content tables in one transaction"]
  B --> C["Serialise and self-validate: parseBundle + checkBundleIntegrity"]
  C --> D{"contentHash equals newest manifest?"}
  D -- yes --> E["Record last checked, stop"]
  D -- no --> F["Write missing image files"]
  F --> G["Write bundle file"]
  G --> H["Read it back: sha256, parse, integrity, counts"]
  H --> I{"All equal?"}
  I -- no --> J["Record error, keep previous set, stop"]
  I -- yes --> K["Write manifest (commit marker)"]
  K --> M["Record last verified time and hash"]
  M --> N["Prune by retention, never the newest verified set"]
```

Images first, manifest last: a bundle can never point at an image that is not in the folder, and a crash at any step leaves either the previous
set intact or an orphan file that restore ignores and `backup:check` reports.

### Triggers (browser only: nothing runs while the app is closed)

- **Start-up** when the newest verified set is older than the interval (default 24 h) and the data changed.
- **After a study session ends** (summary screen), debounced; the point where new review history appears.
- **Tab hidden** (`visibilitychange`) while dirty: best effort only, a long write may not finish.
- **Every 15 minutes** while the tab is visible and dirty, and **Back up now** at any time.
- **Dirty detection** is a cheap fingerprint (table counts plus newest `updatedAt` and `reviewedAt`) compared with the one stored at the last
  backup; `contentHash` stays the final arbiter, so an unchanged database never writes a new file.
- **Single flight** across tabs with the Web Locks API; **backoff** after failures (1, 5, 30 minutes, then stop and show the error).
- Automatic backups **never prompt**. A needed permission renewal surfaces as a banner button.

### Retention

A pure function `selectBackupsToKeep(entries, now, policy)` in `packages/core`, unit-tested with an injected clock and shared by the app and the
CLI. Default policy for `auto` sets: the newest 5, one per day for 7 days, one per week for 4 weeks, one per month for 12 months. It only
considers sets with a valid manifest from the same `installId`, never removes the newest verified set, and ignores `manual` sets
(you made those on purpose). Safety copies use `{ last: 3 }` in their own folder.

### Backup health

Requested, observed and evidence stay separate (the dariamin lesson). New `settings` keys (install-local, never exported):
`backupFolder` (the directory handle), `backupAuto` (on/off and interval), `backupInstallId`, `backupLastAttemptAt`, `backupLastVerifiedAt`,
`backupLastContentHash`, `backupLastError` (message only, no content), `backupRestoreTestedAt`. `lastBackupAt` keeps its meaning for the
manual and download paths so nothing existing changes; the banner uses `backupLastVerifiedAt` when a verifiable sink is linked and says
"(not verified)" for a plain download.

```mermaid
stateDiagram-v2
  [*] --> Unlinked
  Unlinked --> Ready: choose folder
  Ready --> NeedsPermission: browser restarted or permission revoked
  NeedsPermission --> Ready: Reconnect (user click)
  Ready --> Failing: write or verify failed
  Failing --> Ready: next backup verified
  Ready --> Unlinked: unlink
  NeedsPermission --> Unlinked: unlink
```

Banner copy by state: never backed up · last verified backup is N days old · automatic backups paused, click to reconnect the folder · the last
attempt failed (reason; try again) · backup folder not available in this browser.

### Safety snapshots

Before any **replace-restore** and before **Delete all data**, the app writes a verified `pre-restore` / `pre-delete` set. Target: the
linked folder when ready, otherwise the Origin Private File System (`navigator.storage.getDirectory()`, available in Chromium, Firefox and
Safari), otherwise the dialog makes you download a copy first. Keep the newest 3. Settings → **Safety copies** lists them with **Restore**
(through the same restore dialog). A failed snapshot blocks the destructive action unless you choose "Continue without a safety copy".

Be honest in the UI copy: an OPFS snapshot survives a bad restore or Delete all data, but **not** "Clear site data", which wipes OPFS with
IndexedDB. Only the linked folder survives that.

### Restore assistant and restore drill

- **Restore from backup folder:** list sets from their manifests (date, reason, counts, verified, images present n of m, "made by a newer app"
  greyed out); verify the bundle sha256 against the manifest; open the existing restore dialog on it; safety snapshot; replace; load images
  from `media/` (hash-checked, reuse the `mediaFolder.ts` logic over a handle); compare `tableCounts` with the manifest and report "Restore
  verified" or the exact mismatch.
- **First-run entry:** the empty home screen gets "Restore from a backup folder". After site data is cleared the stored handle is gone too, so you
  re-pick the folder there (one click), then it offers to link it again.
- **Restore drill ("Test my latest backup"):** restore the newest set into a **throwaway** `AppDb` (the constructor takes a name), compare
  counts and a per-table digest against the manifest, delete the throwaway database, record `backupRestoreTestedAt` and the result. This is
  the only real proof a backup works; a backup nobody has restored is a hope.

### Browser support

| Capability                                 | Chromium (Chrome, Edge) | Firefox | Safari                            |
| ------------------------------------------ | ----------------------- | ------- | --------------------------------- |
| Linked folder (`showDirectoryPicker`)      | yes                     | no      | no                                |
| Origin Private File System (safety copies) | yes                     | yes     | yes where `createWritable` exists |
| Manual download backup (today)             | yes                     | yes     | yes                               |
| Web Locks, `visibilitychange`              | yes                     | yes     | yes                               |

Checked against MDN in S3 (2026-12-24): `showDirectoryPicker()` is "limited availability" (Chromium only), needs a user click, and rejects with
`AbortError` both when the user backs out and when the browser deems the folder too sensitive, so the two cannot be told apart. `createWritable()` is
Baseline since September 2025, writes through a swap file that replaces the original on `close()` (a half-written backup is never visible), and
throws `NotAllowedError` without write permission and `NotFoundError` when the entry is gone; S3 turns those two into plain-language messages.

Chrome 122+ offers "Allow on every visit" on the folder permission prompt
([Chrome for Developers](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)). The prompt appears when the
stored handle's `requestPermission()` is called on a later visit, or after the permission was revoked because the tab sat in the background; after
three refusals Chrome falls back to its ordinary prompt. S3 keeps the handle in the `settings` table, re-checks `queryPermission()` when the window
regains focus, calls `requestPermission()` from the **Reconnect** click (or from the click that starts a backup), and tells you in the Settings help
text to choose "Allow on every visit". Where there is no linked folder the app keeps today's manual flow, plus OPFS safety copies, and says clearly that
automatic folder backup needs Chrome or Edge.

### Command line: `backup:check`

Read-only by default, for you, for B11's `guard.data-valid`, and for a cron or launchd entry that only _reports_. Never commits, pushes or
schedules itself.

- For each set in `data/backups/`: manifest ↔ bundle sha256, `parseBundle` plus `checkBundleIntegrity` (from `@julia-studyfox/core`), images referenced
  versus present in `data/media/`, orphans (bundle without manifest, manifest without bundle), age of the newest verified set.
- `--max-age-days N` exits 1 when the newest verified set is older; `--apply --yes` prunes per `selectBackupsToKeep` after printing the list.
- Prints the `git add data/backups` line you would run, and does not run it.
- Follows the repo's help conventions ([help.ts](../../tools/gizmo-export/src/help.ts)): compact `-h` with QUICK START, `-h --full`,
  `NO_COLOR`, a `-debug` flag that writes timings and paths to stderr and never card text; failures say to re-run with `-debug`. Exit
  codes: 0 ok · 1 a problem was found · 2 usage error.
- **Placement:** a new command group in `tools/gizmo-export` reuses `help.ts`, `debug.ts`, `redact.ts` and the existing `verify` command, which
  already checks a bundle (counts, schema, integrity). A separate `tools/backup` workspace is the alternative if the name bothers you.

### Privacy and guardrails

- No network, ever. The File System Access API and OPFS are not network calls; `guard.no-network-src` must stay green.
- Backups hold your cards and review history: private repo only, `data/media/` stays gitignored, nothing is ever pushed by the app or the CLI.
- Backups never contain the directory handle or any install-local setting; a test asserts the bundle's `settings` holds only `study`.
- **`media.sourceUrl` can carry signed query parameters** copied from Gizmo's image CDN. S1 decides: drop the query string on write, or apply the
  `redactUrl` rules in [redact.ts](../../tools/gizmo-export/src/redact.ts). `guard.data-valid` covers tracked files.
- Optional passphrase encryption (AES-GCM) is **not** in this item: it matters only if the folder syncs to a third-party cloud, and a lost
  passphrase makes every backup unreadable. Revisit on request.

## Slices

Each slice is one PR. Sizes: S a few files, M a feature with UI and tests. Priority is per slice; the item's priority is the highest.

### S1 — Verified backup core (M, P1)

- **Depends on:** none.
- **Where:** split `createBackup` in [backup.ts](../../apps/web/src/features/importExport/backup.ts) into a pure `buildBackupSet` (text, sha256,
  `contentHash`, manifest) and a `BackupSink` interface (`write`, `read`, `list`, `remove`, `exists`) with the existing manual save and download
  behaviour as two sinks. Add the manifest schema and `selectBackupsToKeep` to `packages/core` with tests; add the health keys to `SETTING_KEYS` in
  [settings.ts](../../apps/web/src/db/repositories/settings.ts); decide the `sourceUrl` question; record **[ADR 0011](../../docs/adr/0011-backup-and-interchange-formats.md) "Backup and interchange
  formats"** from the [decision](#decision-which-formats) above (proposed until you accept it; 0006 was already taken). **Port from the Minecraft game**
  ([findings](#what-the-minecraft-game-does-reviewed-2026-11-30)): a `BackupError` with a `code` (`size`, `invalid`, `incompatible`, `checksum`, `crypto`),
  a size cap checked before `file.text()` in `readBundleFile`, and the sha-256 helper, with the negative cases from its `backups.test.js`.
- **Accept:** a backup is read back and hashed before it counts as verified; an oversized file is refused without being read; each failure shows its own
  message; an unchanged database produces no second file; the banner uses the verified
  time when one exists; existing backup, banner and round-trip tests still pass untouched.
- **Tests:** failure injection at every step (build, write, read-back mismatch, manifest write) leaves the previous set intact and records the error;
  retention table tests with an injected clock; manifest schema accepts and rejects the right shapes.
- **Exit evidence:** `npm run verify` green; no `ExportBundle` or Dexie change.
- **As built:** core has `BackupManifestSchema`, `selectBackupsToKeep(entries, now, installId, policy)` (UTC days, Monday weeks, calendar months),
  `sha256Hex` and `BackupError`; the app has `buildBackupSet`, `createBackup(db, { sink, reason })`, `saveDialogSink`, `downloadSink` and
  `listBackupSets`. The two manual sinks keep nothing (`keepsSets: false`): they write no manifest (it would need a second dialog or download)
  and always write, so "unchanged, no second file" and pruning apply to sinks that keep sets (S2's OPFS, S3's folder; tested with an in-memory
  sink). The save dialog is read back through its file handle, so a dialog backup is verified; a download is recorded as written, not verified.
  `lastBackupAt` is now set only after a readable file also passed verification. Health keys: `backup.installId`, `backup.lastAttemptAt`,
  `backup.lastVerifiedAt`, `backup.lastContentHash`, `backup.lastCheckedAt`, `backup.lastError`; `backupFolder`, `backupAuto` and
  `backupRestoreTestedAt` wait for S3, S5 and S6. Bundle files over 512 MiB are refused before reading (restore and import).

### S2 — Safety snapshots before destructive actions (S–M, P1: the quickest risk reduction)

- **Depends on:** S1. **Can ship before S3.**
- **Where:** an OPFS sink; hook the replace branch in [ImportDialog.tsx](../../apps/web/src/features/importExport/ImportDialog.tsx) and the Delete all
  data flow in [SettingsPage.tsx](../../apps/web/src/features/settings/SettingsPage.tsx); a Safety copies list with Restore in Settings.
- **Accept:** replace-restore and Delete all data first write and verify a snapshot; a snapshot failure blocks the action unless you override; "Undo
  restore" returns counts to exactly what they were; at most 3 are kept; the UI copy says OPFS does not survive "Clear site data".
- **Tests:** unit with fake-indexeddb and an in-memory sink; extend the Chromium round-trip spec with restore → undo → counts identical.
- **As built:** `opfsSink` (`features/importExport/opfsSink.ts`, directory `safety-copies`) is a `keepsSets` sink; `safetyCopies.ts` has `takeSafetyCopy`
  (verified, images included, newest `MAX_SAFETY_COPIES = 3` kept), `listSafetyCopies` and `restoreSafetyCopy`. A library with no content needs no copy;
  where OPFS is missing or the write fails, `SafetyCopyError` blocks the action until the user chooses "without a safety copy". Reasons `pre-restore` and
  `pre-delete` skip the `lastBackupAt` and verified-backup records, so a copy that "Clear site data" would also delete never silences the backup reminder.
  A copy of data identical to the newest copy is not written twice. Undo is `restoreSafetyCopy`, which first takes its own `pre-restore` copy. Settings →
  Backup lists the copies (`SafetyCopies.tsx`). Delete all data also clears settings, which a copy does not carry, apart from the study settings, mascot
  choice and name it restores.

### S3 — Linked backup folder (M, P1)

- **Depends on:** S1.
- **Where:** extend `DirectoryHandleLike` in [fileAccess.ts](../../apps/web/src/lib/fileAccess.ts) with the write-side methods and
  `queryPermission`/`requestPermission`; new `features/importExport/backupFolder.ts` (link, unlink, permission state, handle stored in `settings`);
  a **Backup folder** card in Settings; banner states from the diagram above; keep the folder link when Delete all data clears the other settings.
- **Accept:** choose folder → Back up now writes a verified set without a picker; the link survives a reload; a simulated `prompt` permission shows
  the banner and **Reconnect** restores it; Firefox and Safari show an honest "not supported here" note and keep the manual flow.
- **Tests:** an in-memory fake directory handle for unit tests; Chromium e2e uses an init script that makes `showDirectoryPicker` return a
  sub-directory of OPFS, so no real folder is touched.

- **As built:** `features/importExport/backupFolder.ts` owns the link: `linkFolder` (picker in `readwrite` mode, creates `backups/` at once so an unwritable
  folder fails now, not at the first backup), `unlinkFolder`, `folderState` (`unsupported`, `unlinked`, `ready`, `needs-permission`), `resolveFolderSink`
  and `BackupFolderError` (`permission`, `missing`). The handle is a `settings` row (`backup.folder`; Chromium stores file handles in IndexedDB), never
  exported. `directorySink.ts` is the one `BackupSink` over a directory handle; `opfsSink` (S2) and the folder sink are thin wrappers over it, and the
  folder sink writes `<linked folder>/backups/` (choose the project's `data/` and it matches `data/README.md`). Settings → Backup has a **Backup
  folder** card (`BackupFolderCard.tsx`: choose, Back up now, Reconnect, Change, Unlink) beside the unchanged **Export backup**, which stays the manual
  save dialog or download. The banner's "Back up now" goes to the folder when one is linked (`useBackupAction`, target `auto`); while the folder is
  disconnected the banner shows **Reconnect folder** instead, whatever the age of the last backup, and can be snoozed for 3 days like the ordinary
  reminder. `useBackupFolder` re-checks permission when the window regains focus. Delete all data keeps `backup.folder` and `backup.installId`
  (`SETTINGS_KEPT_ON_DELETE`). Safety copies stay in OPFS, outside the linked folder, so they never add noise to a git-tracked `data/backups/`.
  Manifests now land in `data/backups/`, so three consumers learned about them: the dev service ignores `*.manifest.json`, `guard.data-valid` checks
  them with `parseBackupManifest` instead of as bundles, and the `start-gizmo.sh` "latest backup" line skips them. Known side effect: under
  `./start-gizmo.sh` the dev service still announces a bundle the app has just written ("Backup file added"); B13 I1 owns that.
  After review: every backup to a sink that keeps sets (the folder and OPFS safety copies) runs inside the Web Lock `studyfox:backup` (an
  in-page queue where the browser has none), so two tabs never pick the same file name or clean up each other's set; the save dialog is not
  locked. "Unchanged" now re-reads the newest set's bundle and checks its size, checksum and restore rules; a damaged or missing bundle gets a
  fresh set under a new name, beside the damaged one. A refused folder permission is recorded in `backup.lastAttemptAt` and
  `backup.lastError` like any other failed backup (`recordBackupFailure`), and `guard.data-valid` scans manifests for tokens as it does bundles.
- **Not in S3:** the "last attempt failed" banner state (S5, with the automatic triggers; a manual failure already shows a toast and records
  `backup.lastError`), images next to the bundle (S4), listing and restoring from the folder (S6).

### S4 — Images in the backup set (M, P1)

- **Depends on:** S3.
- **Where:** content-addressed `media/<sha256>.<ext>` writer (incremental: skip a name that exists with the same size), written before the bundle;
  manifest `media` block; generalise `importMediaFiles` in [mediaFolder.ts](../../apps/web/src/features/importExport/mediaFolder.ts) to read from
  a handle as well as from `File[]`; report missing images on restore.
- **Accept:** paste an image, back up, delete all data, restore: the image renders; a second backup writes zero image files; a corrupted image
  file is refused by hash; missing images are listed, not silent.
- **Tests:** sink call counts for the incremental case; hash-mismatch and missing-file cases.

- **As built:** a sink that keeps sets can have a `media` store (`MediaStore` in `backupSinks.ts`: `names`, `size`, `write`, `read`, `remove`); only the linked
  folder has one (`folderMedia`, over the `media/` subfolder beside `backups/`; `directoryMedia` is the directory-handle implementation). Before the bundle,
  `createBackup` runs `storeImages` (`backupImages.ts`): it lists the folder once, treats a file named `<sha256>.<ext>` as already there when it has the
  expected size (16 checks at a time), and writes the rest (4 at a time) from the library, so a second backup writes none and a deleted file is put back.
  Each written file is read back and hashed against its name; a mismatch removes the file and fails the backup as a `checksum` error. Bytes the library does
  not hold, or holds damaged (they no longer hash to their id), cannot be saved: those ids come back as `missing`, the backup still succeeds, and a toast says
  "Images not saved: N". The manifest's `media` block (`referenced`, `inFolder`, `missing`; omitted for a library with no images) records it, and "unchanged"
  now needs the same block too, so a first backup after S3, or image bytes loaded later, writes a new set although the text did not change. The file names come
  from `mediaFileName` in core (the exporter's names, `.bin` for an unknown type), so a linked `data/` holds one copy of each image. The folder card always backs up
  without embedding (the "Include images" choice now says it is for Export backup); safety copies still embed images in OPFS. Loading is one loop for both sources:
  `importMediaFiles` (picked files) and `importMissingMedia` (only the ids the library lists without bytes, read from a `MediaStore`; 4 at a time, each hash-checked,
  with `notFound` and `mismatched` reported). A **replace** restore loads from the linked folder at once when permission is already granted
  (`loadImagesFromLinkedFolder`, shown as a progress count in the dialog and a toast with the counts); Settings → Import has **Load images from backup folder**
  (it may ask for permission again) and lists every id still without bytes. No `ExportBundle` or Dexie change.
- **Not in S4:** verifying every existing image file (size only; `backup:check` in S7 hashes them all), pruning image files nothing refers to (S7), restoring from
  the folder's list of sets (S6). (`buildBackupBundle` read every image into memory at once until S5, which reads the rows one at a time.)

### S5 — Automatic triggers (M, P1)

- **Depends on:** S3 (and S4 so an automatic set is complete).
- **Where:** a `useAutoBackup()` hook mounted next to `ensurePersistenceRequested` in [App.tsx](../../apps/web/src/App.tsx); a hook point at the
  study summary; Web Locks single flight (the `studyfox:backup` lock already exists since S3); backoff; Settings: automatic on/off and interval (1 h, 1 day default, 1 week).
- **Accept:** with a fake clock, start-up after 25 h writes exactly one set; two tabs write one; unchanged data writes nothing and only moves
  "last checked"; failures back off and show the reason; finishing a session triggers a backup; a `needs-permission` state pauses it and shows the banner.
- **Tests:** unit with injected clock and lock; Playwright `page.clock` for the 24 h case.

- **As built:** `autoBackup.ts` holds the rules and `useAutoBackup()` (mounted in `App.tsx`) starts them. Nothing runs while the app is closed. `createAutoBackup(db, env)`
  makes one pass at a time (a promise chain per tab; across tabs `createBackup` already runs inside the Web Lock `studyfox:backup`) and does nothing when: automatic
  backups are off; there is no folder that can be written **right now** (it never asks for permission; `needs-permission` shows the existing Reconnect banner and the
  Settings note "Paused until you reconnect the folder"); the library is empty (so an empty set can never become the newest backup; `hasContent` is now shared with the
  safety copies); a failure's wait is not over; or nothing changed here since the last backup. Otherwise a backup is due when the newest set's verified time, or the last
  "nothing changed" check (`backup.lastCheckedAt`), is at least one interval old (1 hour, 1 day or 1 week; default **on, daily**, kept by Delete all data like the folder
  link), or the newest set is dated more than an interval in the future (clock set back). A finished study session needs no interval, only five minutes since the last
  backup. "Newest" means the newest verified set from this installation, so another browser profile using the same folder cannot postpone its schedule. Changing or
  reconnecting the folder also marks the destination as needing a fresh check; Dexie observes the folder setting so this happens in every open tab. `createBackup`
  stays the judge: unchanged data writes no file, only moves "last checked", and clears an earlier stored failure. Triggers: 3 s after the app opens;
  every 15 minutes while the tab is visible; 20 s after a session summary (`STUDY_SESSION_ENDED`, fired from the summary when something was answered; a second summary
  restarts the wait, and hiding the tab runs it at once); when the tab is hidden; and the retry after a failure. Failures back off 1, 5 and 30 minutes, then automatic
  tries stop until a backup works (any backup, even a manual one, clears the stored error), the folder is linked again, or the app reopens. A write that finds permission gone
  is a pause, not a failure (no backoff). The banner has a failed state (`Your last backup attempt failed.`, the reason in plain language and **Try again**), driven by
  `backup.lastError`, which now also records whether the folder was the problem; it outranks the "last backup is old" reminder and yields to the Reconnect state.
  **Differences from the design above:** dirty detection is an in-memory flag per tab, set by Dexie's `storagemutated` event for the tables a backup contains (writes in
  other tabs arrive through Dexie's BroadcastChannel; settings and import history are ignored, since a backup writes its own progress there, except the linked-folder
  setting), and unknown at start counts as changed; the stored fingerprint was not needed because `contentHash` is the arbiter and the flag only avoids rebuilding the bundle
  every 15 minutes. "Tab hidden" is one more moment to check the same rules rather than a forced backup. `buildBackupBundle` now reads image rows one at a time and keeps bytes
  only for embedded images and mascots.
  No `ExportBundle` or Dexie change; `backup.auto` is an install-local settings row, never exported.
- **Not in S5:** a restore drill or any use of the sets (S6), pruning of image files (S7), and no scheduling while the app is closed (not possible in a browser).

### S6 — Restore assistant and restore drill (M, P1)

- **Depends on:** S2, S3, S4.
- **Where:** Settings **Restore from backup folder**, the first-run empty-state entry, and **Test my latest backup** (throwaway database).
- **Accept:** link → backup → Delete all data → restore from the first-run screen: counts and review history are identical and images render; a
  file with one byte changed is refused with a hash message; the drill reports a deliberately injected count mismatch.
- **Tests:** Chromium e2e on the shared fixtures (extends `roundtrip.spec.ts`), plus the scale spec (2,200 cards) timed for backup and drill.

### S7 — `backup:check` and prune (S–M, P2)

- **Depends on:** S1.
- **Where:** the command group described under [Command line](#command-line-backupcheck); tests use temp directories and synthetic sets only.
- **Accept:** a corrupted, orphaned, stale and healthy fixture each give the documented output and exit code; `--apply` without `--yes` changes
  nothing; B11's `guard.data-valid` can call the same verify function.

### S8 — Readable Markdown mirror (S, P3, optional)

- **Depends on:** S3.
- **Where:** a pure `deckToMarkdown` in `packages/core` (highlights stay `==x==`, images link to `../media/<sha256>.<ext>`), written to
  `readable/<deck>.md` after each verified backup.
- **Accept:** opens in any editor, golden-file test, no secrets, diffs cleanly in git. Skip it if B3 print covers the need.

## Verification summary

- Unit (Vitest, fake-indexeddb, in-memory sinks): every slice. E2E (Chromium, OPFS-backed fake picker): S2, S3, S4, S5, S6. Firefox and WebKit
  (B11 `browser.cross`): the manual flow and OPFS safety copies still work with no File System Access API.
- No test or CLI run touches the real `data/` or your real backup folder. Fixtures stay synthetic.
- Each new rule gets one deliberate failing run recorded in the PR (for example a corrupted manifest) before it is trusted.

## Open decisions (recommended default first)

1. **Where does the folder point?** Recommended: the repo's `data/` (matches the data README). Alternative: a cloud-synced folder, with the encryption caveat above.
2. **Automatic interval.** Recommended: 24 h plus after each session.
3. **Block destructive actions when the safety copy fails?** Recommended: yes, with an explicit override.
4. **Keep the folder link on Delete all data?** Recommended: yes (S3).
5. **Manifest as a sidecar or inside the bundle.** Recommended: sidecar (no version bump).
6. **CLI home.** Recommended: `tools/gizmo-export` command group; alternative a new `tools/backup` workspace.
7. **`sourceUrl`.** Recommended: drop the query string on write.
8. **Retention numbers.** Recommended: 5 + 7 daily + 4 weekly + 12 monthly; adjust after measuring bundle size at 2,200 cards. Measured
   2026-12-25 by B11 T7 (`scale.spec.ts`): 2,200 synthetic cards with 550 reviews make a 1.18 MB bundle without images, so the full 28 sets
   are about 33 MB plus images (S4 shares those across sets). Real cards may be longer; recheck with the rescued bundle.
9. **Automatic restore drill?** Recommended: manual with a reminder, not automatic (it is heavy and rewrites a scratch database).
10. **Checksum inside the bundle (the Minecraft envelope) or only in the sidecar?** Recommended: sidecar now. A downloaded file then has no checksum, only
    the schema and integrity checks; revisit with the next planned `ExportBundle` bump rather than bumping for this alone.

## Not in scope

A server, accounts or cloud-provider APIs; cross-device sync; automatic commit, push or any scheduling that does either; scheduling or automating
the Gizmo scraper (AGENTS.md: it runs at your discretion, read-only, never unattended); passphrase encryption (see Privacy).

## Docs to update as slices land

[README.md](../../README.md) Backups section, [02-architecture.md](../../docs/02-architecture.md) (data-loss mitigations),
[03-data-model.md](../../docs/03-data-model.md) (manifest, settings keys), [data/README.md](../../data/README.md) (layout), the Phase 2 line in
[06-roadmap.md](../../docs/06-roadmap.md), the backup flows in [diagrams/03-app-flows.md](../../diagrams/03-app-flows.md), the area map in
[08-test-plan.md](../../docs/08-test-plan.md), and the [backlog index](../README.md) (move this file to `partially-done/` with the first merged slice,
to `done/` with the last).

## Progress log

| Slice | Status | Date       | PR / note                                                                                                                                                                                                                                                                        |
| ----- | ------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1    | built  | 2026-12-01 | PR #32. Manifest sidecar, `sourceUrl` query dropped, ADR 0011; no `ExportBundle` or Dexie change                                                                                                                                                                                 |
| S2    | built  | 2026-12-24 | PR #46. OPFS sink, safety copies before replace-restore and Delete all data, undo list in Settings; no `ExportBundle` or Dexie change                                                                                                                                            |
| S3    | built  | 2026-12-24 | PR #47. Linked folder (Chromium), folder sink, Backup folder card, Reconnect banner, link kept on Delete all data; manifests in `data/backups/` handled by the dev service, `guard.data-valid` and `start-gizmo.sh`; no `ExportBundle` or Dexie change                           |     |
| S4    | built  | 2026-12-25 | PR #49. `media/<sha256>.<ext>` beside `backups/` in the linked folder, written before the bundle, incremental and read back; manifest `media` block; restore loads images from the folder; missing ones are listed; no `ExportBundle` or Dexie change                            |
| S5    | built  | 2026-12-25 | PR #51. `autoBackup.ts` and `useAutoBackup()`: opening, every 15 minutes, after a study session and on hiding the tab; interval setting (default daily); 1/5/30-minute backoff; permission pause; banner failed state; images read row by row; no `ExportBundle` or Dexie change |     |
| S6    | open   |            |                                                                                                                                                                                                                                                                                  |
| S7    | open   |            |                                                                                                                                                                                                                                                                                  |
| S8    | open   |            | optional                                                                                                                                                                                                                                                                         |
