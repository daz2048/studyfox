# 03 — App flows

How the browser app starts, routes, imports, backs up, restores and renders card content.
Code: [apps/web/src](../apps/web/src).

## Startup

IndexedDB is scoped to the origin, which is why Vite is pinned to port 5173 with `strictPort`. Dexie opens the database lazily on
its first query; the persistence request is a one-off that happens on first run.

```mermaid
sequenceDiagram
  autonumber
  participant Br as Browser
  participant Main as main.tsx
  participant App as App.tsx
  participant Db as db/dexie.ts
  participant Per as db/persist.ts

  Br->>Main: load index.html from localhost:5173
  Main->>Main: import KaTeX css and styles/index.css
  Main->>App: createRoot().render(StrictMode, App)
  App->>Db: module load creates AppDb, applies DB_VERSIONS
  App->>App: DbProvider > ToastProvider > BrowserRouter > AppRoutes
  App->>Per: useEffect: ensurePersistenceRequested(db)
  Per->>Db: getSetting persistAskedAt
  alt never asked
    Per->>Br: navigator.storage.persist()
    Per->>Db: setSetting persistAskedAt = now
  else already asked
    Per-->>App: return, nothing to do
  end
```

## Routes and navigation

`AppShell` wraps every page. `ErrorBoundary` is keyed by pathname, so a crash on one page does not survive navigating away.

```mermaid
flowchart LR
  shell["AppShell (layout route)<br/>nav · BackupBanner · ErrorBoundary · Outlet"]

  home["/  HomePage<br/>StatsPanel + DeckList"]
  deck["/decks/:deckId  DeckPage<br/>card list · CardEditor · in-deck search"]
  studyall["/study  StudyPage<br/>all active decks"]
  studydeck["/study/:deckId  StudyPage<br/>one deck"]
  search["/search  SearchPage"]
  settings["/settings  SettingsPage<br/>backup · restore · import · study settings · storage"]
  nf["*  Page not found"]

  shell --> home
  shell --> deck
  shell --> studyall
  shell --> studydeck
  shell --> search
  shell --> settings
  shell --> nf

  home -- "deck title" --> deck
  home -- "Study button" --> studydeck
  home -- "Study due cards" --> studyall
  deck -- "Study" --> studydeck
  studydeck -- "exit" --> deck
  studyall -- "exit" --> home
  search -- "result (deck, or card via ?card=)" --> deck
  shell -. "backup banner link" .-> settings
```

## Importing a bundle

Importing a Gizmo export and restoring a backup are the same code path. The only difference is the dialog's default:
`purpose="restore"` starts in **replace** mode, `purpose="import"` in **merge** mode.
Merging is idempotent: items are matched by `origin.gizmoId` first, then by id, so importing the same file twice changes nothing.
Decks and cards deleted here are left out (with every card of a deleted deck) unless the dialog's "Bring back what I deleted" is
ticked; their review history was kept, and a brought-back item takes its old id so the history lines up again.

```mermaid
sequenceDiagram
  autonumber
  actor U as You
  participant Dlg as ImportDialog
  participant Imp as importBundle.ts
  participant Core as packages/core
  participant Db as Dexie (IndexedDB)

  U->>Dlg: pick file (Settings: Import bundle or Restore from backup)
  Dlg->>Imp: readBundleFile(file)
  Imp->>Imp: file.text(), JSON.parse, sha256 as provenance hash
  Imp->>Core: parseBundle (zod) then checkBundleIntegrity
  Core-->>Imp: value, errors, warnings
  alt schema or integrity errors
    Imp-->>Dlg: ok false, errors
    Dlg-->>U: show errors, nothing written
  else valid
    Imp-->>Dlg: ok true, bundle, warnings
    U->>Dlg: choose merge or replace (and overwrite)
    Dlg->>Imp: previewImport(db, bundle, options)
    Imp->>Db: read-only transaction, planImport
    Db-->>Dlg: added, updated, skipped per table
    U->>Dlg: confirm
    Dlg->>Imp: importBundle(db, bundle, options)
    Imp->>Imp: decodeMedia: base64 to Blob, verify sha-256
    Imp->>Db: ONE rw transaction over all tables
    Note over Imp,Db: planImport resolves folders, decks, cards by origin.gizmoId then id,<br/>keeps bundle ids unless taken (then new ULID), leaves out items in deletions,<br/>pulls schedules along with written cards
    opt replace mode
      Imp->>Db: clear folders, decks, cards, schedule, reviewLogs, deletions<br/>delete media not listed in the bundle
    end
    Imp->>Db: bulkPut folders, decks, cards (+contentHash), schedule, reviewLogs, media
    Imp->>Db: importRuns.add (source, bundleHash, mode, counts)
    Db-->>Dlg: runId, counts, warnings
    Dlg-->>U: toast with counts
  end
```

Images are separate: bundle media rows are metadata unless the bundle embeds `dataBase64`. **Settings → Load media folder** runs
`importMediaFiles`, which accepts files named `<sha256>.<ext>` and rejects any whose bytes do not hash to the name.

## Backup and restore

A backup is written only after it has re-validated itself, and `lastBackupAt` is recorded only if the file was actually saved.

```mermaid
sequenceDiagram
  autonumber
  actor U as You
  participant UI as Settings or BackupBanner
  participant Bk as backup.ts
  participant Db as Dexie (IndexedDB)
  participant Core as packages/core
  participant Fa as lib/fileAccess.ts

  U->>UI: Export backup (optionally include images)
  UI->>Bk: createBackup(db, includeMedia)
  Bk->>Db: ONE read transaction over contentTables
  Db-->>Bk: folders, decks, cards, schedule, reviewLogs, media
  Bk->>Bk: drop contentHash, drop orphan schedule and review rows
  Bk->>Bk: serializeBundle: one record per line (diff-friendly)
  Bk->>Core: parseBundle and checkBundleIntegrity on its own output
  alt backup fails its own checks
    Bk-->>UI: throw, nothing written
  else valid
    Bk->>Fa: saveTextFile(julia-studyfox-backup-stamp.json)
    alt File System Access available
      Fa-->>Bk: saved (or cancelled on AbortError)
    else picker blocked or unsupported
      Fa-->>Bk: downloaded via anchor click
    end
    opt not cancelled
      Bk->>Db: setSetting lastBackupAt = now
    end
    Bk-->>UI: status, fileName, counts
  end
```

With a linked folder (Chrome and Edge) the set is a bundle, its manifest and the images, written in that order so a set never points at an image that is
not there. Restoring brings the images back from the same folder:

```mermaid
sequenceDiagram
  autonumber
  actor U as You
  participant Bk as createBackup
  participant Im as storeImages
  participant Db as Dexie (IndexedDB)
  participant Fo as Linked folder (backups/ and media/)

  U->>Bk: Back up now
  Bk->>Db: read tables, build and self-validate the bundle
  Bk->>Im: images the bundle lists
  Im->>Fo: list media/, check size of each expected file
  loop each image not there yet
    Im->>Db: read the stored bytes (hash must equal the id)
    Im->>Fo: write media/sha256.ext, read it back, hash it
  end
  Im-->>Bk: referenced, inFolder, missing (no good bytes here)
  alt same text and same image block as the newest set
    Bk-->>U: unchanged, no new set
  else
    Bk->>Fo: write the bundle, read it back, then write the manifest (with media block)
    Bk-->>U: done; images not saved are named
  end

  Note over U,Fo: Later: Delete all data, then Restore with Replace
  U->>Db: replace the library (images listed, bytes not stored)
  Db->>Fo: read only the missing ids from media/ (4 at a time)
  Fo-->>Db: files whose hash equals their name are stored; the rest are listed
```

While the app is open and a folder is linked, backups also start by themselves. Each trigger runs the same checks, one pass at a time, and never asks the
browser for permission:

```mermaid
flowchart TD
  T["Trigger: 3 s after opening · every 15 min while visible · 20 s after a study session · tab hidden · retry after a failure"] --> S{"Automatic backups on?"}
  S -- no --> Z["Do nothing"]
  S -- yes --> F{"Folder linked and writable now?"}
  F -- "needs permission" --> P["Pause: the banner offers Reconnect"]
  F -- "not linked or unsupported" --> Z
  F -- yes --> E{"Library empty?"}
  E -- yes --> Z
  E -- no --> W{"Waiting after a failure?"}
  W -- yes --> Z
  W -- no --> D{"Something changed here since the last backup?"}
  D -- no --> Z
  D -- yes --> I{"Newest set or last check an interval old? (a finished session: 5 minutes)"}
  I -- no --> Z
  I -- yes --> B["createBackup: images, bundle, manifest, prune"]
  B -- "same data as the newest set" --> C["No file; last checked moves"]
  B -- written --> G["New auto set"]
  B -- failed --> R["Record the reason; retry after 1, 5, 30 minutes, then stop; banner shows it with Try again"]
```

The banner is driven by `backupStatus()` and appears whenever there is data and the status is not `fresh`:

```mermaid
stateDiagram-v2
  [*] --> never: no lastBackupAt
  never --> fresh: backup saved
  fresh --> stale: older than BACKUP_STALE_DAYS (7)
  stale --> fresh: backup saved
  never: never (banner shown)
  stale: stale (banner shown)
  fresh: fresh (banner hidden)
```

Restore is the import sequence above with `purpose="restore"`: validate, preview, then a single transaction that replaces
the content tables and writes back the study settings the backup carries. `importRuns` and install-local settings such as
`lastBackupAt` are not part of a backup (see [05-data-model.md](05-data-model.md)).

## Rendering card Markdown

Card text comes from a third party and is turned into HTML, so sanitising is mandatory and covered by tests.
Stored images are placeholders in the sanitised HTML and are resolved to object URLs afterwards, from IndexedDB.

```mermaid
flowchart TB
  md["Rich.md<br/>Markdown with ==highlights==, $math$ and media:SHA256 images"]
  cache{"in LRU cache?<br/>(500 entries)"}
  parse["marked (GFM, breaks)<br/>+ extensions"]
  hl["==text== to mark.hl"]
  math["$ and $$ to KaTeX renderToString<br/>(trust false, Pandoc price rule)"]
  img["media:SHA256 to img data-media-id"]
  purify["DOMPurify.sanitize<br/>html + svg + mathml profiles<br/>forbid style, form, input, button, textarea, select<br/>style attribute allow-list, links get noopener"]
  html["safe HTML string"]
  comp["components/Markdown<br/>dangerouslySetInnerHTML"]
  find["effect: find img[data-media-id]"]
  lookup{"db.media.get(sha)<br/>has blob?"}
  url["URL.createObjectURL(blob)<br/>img.src = url"]
  missing["alt + 'image not loaded'<br/>class md-missing"]
  revoke["revokeObjectURL on change or unmount"]

  md --> cache
  cache -- "hit" --> html
  cache -- "miss" --> parse
  parse --> hl
  parse --> math
  parse --> img
  hl --> purify
  math --> purify
  img --> purify
  purify --> html
  html --> comp --> find --> lookup
  lookup -- "yes" --> url --> revoke
  lookup -- "no" --> missing

  classDef safe fill:#dcfce7,stroke:#15803d,color:#14532d
  classDef risk fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
  class purify,html safe
  class md risk
```
