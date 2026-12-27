# 02 — Architecture

```
┌────────────────────────── Browser (Chromium, localhost:5173 fixed) ───────────────────────────┐
│ React 19 + TS + Vite                                                                           │
│   features/ (decks, cards, study, importExport, publicDecks, search, stats, settings)          │
│        │                                                                                       │
│        ▼                                                                                       │
│   packages/core  (pure TS: zod schemas, content parser, question generators, FSRS wrapper)     │
│        │                                                                                       │
│        ▼                                                                                       │
│   Dexie (IndexedDB)  ──  navigator.storage.persist()  ──  File System Access API backups       │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
        ▲ import bundle (file picker) or lazy catalogue chunk         │ export backup JSON
        │                                                            ▼
 tools/gizmo-export (Node + Playwright, run locally)          data/backups/*.json (committed)
        │ snapshot + normalize
        ▼
 imports_gizmo_ai/ (dated exact source + generated catalogue)
```

## Stack

Vite 8, React 19, TypeScript 6 (strict), React Router, Tailwind 4, Dexie + `dexie-react-hooks`, `ts-fsrs` v6, zod 4, KaTeX,
MiniSearch, i18next (interface languages: [10-i18n.md](10-i18n.md)). Tests: Vitest (+ `fake-indexeddb`, Testing Library) and Playwright e2e. npm workspaces. ESLint + Prettier.

## Packages

| Package              | Responsibility                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `packages/core`      | Schemas (`ExportBundle v6`, cards), highlight/cloze/media helpers, question builder + grading, scheduler |
| `apps/web`           | UI, Dexie persistence, import/backup/restore, study session                                              |
| `tools/gizmo-export` | Playwright CLI: recursive extract, exact snapshots/diffs, media, normalize, verify, catalogue build      |

## Browser-only risks and mitigations

IndexedDB lives per origin in one browser profile and can be wiped by "clear site data", profile loss or an origin change.

1. **Fixed origin**: Vite `server.port = 5173` with `strictPort` (a different port is a different, empty database).
   `./start-gizmo.sh` moves to another port only when 5173 belongs to another program, and warns that the data there is separate.
2. `navigator.storage.persist()` is requested on first run (and again when the app is installed); Settings shows the status. A phone is
   the riskiest place for this: Safari may clear a website's data after weeks unused, so Settings also explains how to add the app to the
   home screen.
3. **Backups are first-class**: Settings → Export backup / Restore (schema-versioned JSON). In Chrome and Edge the File System Access API can write
   into a linked folder (choose the project's `data/` and backups land in `data/backups/`, each read back and checked, with a manifest sidecar;
   backups to a folder run one at a time across tabs, and an earlier set counts as up to date only while its bundle still checks out; images are saved once each as
   `data/media/<sha256>.<ext>` before the bundle, and a replace restore loads them back; while the app is open with a folder linked, backups also run by themselves,
   after opening, every 15 minutes, after a study session and when the tab is hidden, and never ask for permission); elsewhere
   there is a save dialog or a normal download. A banner appears when there is no backup, the last backup is > 7 days old, or the linked folder needs
   permission again; "Remind me in 3 days" temporarily hides it on this device without marking a backup as made.
4. Backups are committed to the private repo (text only). Working images stay in ignored
   `data/media/<sha256>.<ext>`. Reviewed public deck content is stored content-addressed under
   `imports_gizmo_ai/` and generated as lazy app chunks.
5. Import is **idempotent** (upsert by `origin.gizmoId`) so re-importing a newer scrape never duplicates. Files from other apps (CSV/TSV, Anki
   "Notes in Plain Text", Anki `.apkg`, pasted lines) are converted in the browser to a content-only bundle and go through the same preview and merge;
   their ids derive from the Anki GUID or the deck path and question text, so they are idempotent too
   ([03-data-model.md](03-data-model.md#importing-from-other-formats), [ADR 0009](adr/0009-anki-packages-fflate-sqljs.md)).
6. Dexie versioned migrations with a migration test that opens a fixture of each old version.
7. Future AI (Phase 3): key stored locally, calls go browser → provider (BYOK); no proxy.

## Phones: install and offline

The layout is responsive; touch devices (`@media (pointer: coarse)`, Tailwind `pointer-coarse:`) get 44 px hit areas, 16 px form fields
(iOS Safari zooms on smaller ones), no keyboard-shortcut hints, full-screen dialogs and, during a study session, a compact top bar, no
banners and a sticky bottom action bar (`features/study/actionBar.ts`). A manifest and icons make the app installable, and a small
service worker ([apps/web/sw/sw.js](../apps/web/sw/sw.js), emitted by `offlineWorker` in `vite.config.ts`) precaches the app shell so it opens
without a connection. It touches only same-origin files, never your cards. Details and the update flow:
[09-github-pages.md](09-github-pages.md#phones-install-and-offline).

## Security

Card content originates from a third party and is rendered as HTML: output is always sanitised (DOMPurify) and covered by a test.
The app makes no network requests except for live weather, which is on by default and can be switched off (below; the offline service worker only answers same-origin requests
from its cache and the network), so no card can load anything remote: only `media:` images render (from stored blobs), and every
other image source, `srcset`, media element and SVG image is stripped and shown as a placeholder. A Content-Security-Policy in
`apps/web/index.html` (`img-src 'self' blob:`) backs this up in the browser. `media-src 'self'` lets only the app's own background
sounds play: the top-bar sound button picks a random file from the repo-root `sounds/` folder (found at build time, see
[sounds/README.md](../sounds/README.md)); they are not precached for offline use.
**Live weather** ([ADR 0008](adr/0008-optional-weather-requests.md)) is the one feature that talks to the internet. It is on by default and can be
switched off in Settings → Appearance: on a first visit with no place yet, the app asks `ipwho.is` once for an approximate place (which reveals your IP
address), then sends coordinates rounded to about 1 km to `api.open-meteo.com`; a typed city name goes to `geocoding-api.open-meteo.com`. Requests carry no cookies and
no referrer. Only `features/weather/http.ts` may call `fetch` (the `guard.no-network-src` stage allows its one marked line), the built-output guard lists
those hosts and the two attribution links as the only remote hosts, and the production CSP gets `connect-src 'self'` plus the three hosts at build time
(`connectSrc` in `vite.config.ts`; the development server keeps none so hot reload works). The place and the last answer live in `localStorage`, not in
backups. A failed, unknown or stale (over two hours) answer shows no weather; the scenery falls back to the scene picked by hand.
**Planned: opt-in Social** ([ADR 0010](adr/0010-optional-social-self-hosted.md), proposed, not built; plan in [B25](../backlog/social/B25-social.md)). It would call a separately operated Node/PostgreSQL API on a self-hosted VM, only after sign-in, through one network module and an explicitly configured CSP host. GitHub OAuth secrets and user sessions stay on that server. Until it is built, the sentence above stays true.

**Proposed: opt-in Google Analytics** ([ADR 0012](adr/0012-opt-in-analytics.md)). No Google tag or network exception has been added. The proposal
requires validating GA delivery in an isolated frame that cannot access the app's cards, study data or raw routes. Weather is unaffected.

The public-deck catalogue is shipped as static Vite chunks and imported into IndexedDB only after the
user confirms the preview; it does not contact Gizmo at runtime.
Home-page mascots: built-in ones are the image files in the repo-root `mascots/` folder, found at build time with
`import.meta.glob` (a static site cannot list a folder at runtime) and emitted as hashed files, never inlined as `data:` URLs, so the
CSP still allows them. Uploaded mascots are checked by their bytes (PNG/APNG, GIF, WebP, JPEG, SVG), uploaded SVGs are sanitised with
DOMPurify, and every mascot renders through `<img>` from `'self'` or a `blob:` URL, which never runs scripts. `<img>` also keeps each SVG's
styles to itself, which matters because several built-ins share class names. `mascots.json` gives each one a category (busy day, everyday,
seasonal) for the Settings picker, which shows eight tiles until "Show all" opens the sections, and a `wide` flag for 3:2 scenes, drawn 1.5×
as wide. Picker previews show a still first frame; only the chosen or hovered tile animates.
No secrets are stored in the app; the Gizmo browser profile used by the exporter is gitignored and must be deleted after use.
