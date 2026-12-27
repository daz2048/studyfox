# 08 — Test strategy, quick loops, full smoke and CI plan

Status: **T0–T8 and T10 are implemented** (runner, quick loops, contracts, guards, browser scenarios, the 2,200-card browser-scale budget,
smoke evidence and coverage floors; see the [progress log](#progress-log)). B17 owns T1 and
PR CI is done; scheduled smoke is deliberately not planned.
Backlog items: [B11](../backlog/done/B11-test-tiers-and-full-smoke-gate.md) (runner, profiles and smoke evidence) and
[B17](../backlog/done/B17-github-actions-ci.md) (GitHub Actions). The full smoke gate is local-only to preserve free Actions
minutes; PR CI remains the inexpensive verify plus Chromium/mobile path.

## Resume contract

Before starting a slice, read this file, [AGENTS.md](../AGENTS.md) and [06-roadmap.md](06-roadmap.md). Check the branch and worktree first
and preserve unrelated changes. Record the slice, start time and next action in the [progress log](#progress-log). Never commit or push
without explicit approval.

## Goals

1. **A fast loop while developing:** seconds, scoped to what changed, no build, no browser by default.
2. **A full smoke gate before a PR:** everything `verify` does, plus the production build in real browsers, privacy and contract guards,
   scale and the one-command start. Run once on the final tree. Result recorded as evidence tied to that exact tree.
3. **CI on GitHub Actions** that runs the same stages from the same inventory, so local and CI cannot drift.
4. **No regression in what the app promises:** your cards survive import, study, backup, wipe and restore; content is sanitised; nothing
   touches the network; the Gizmo scraper stays read-only.

Why the full smoke is still "before PR only" even though this app has no sound or windows (unlike dariamin): it costs minutes, it is noisy,
and a green result is only meaningful on the final tree. While developing, use the fast and area profiles.

## Baseline (measured 2026-11-29, this Mac, Node 26.12.1, Vitest 5.1.2)

| Stage                          | Result                                                                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format:check`                 | 1.4 s                                                                                                                                                                  |
| `lint`                         | 1.9 s                                                                                                                                                                  |
| `typecheck` (all workspaces)   | 3.8 s                                                                                                                                                                  |
| unit `packages/core`           | 41 tests, 0.9 s                                                                                                                                                        |
| unit `tools/gizmo-export`      | 135 tests, 0.9 s                                                                                                                                                       |
| unit `apps/web`                | 123 tests, 11.5 s. **`start.test.ts` alone is 10.3 s** (9 tests spawn Bash with mocks); `scale.test.ts` 1.9 s; the other 14 files total about 2 s                      |
| `build`                        | 2.5 s (`dist` is 2.1 MB)                                                                                                                                               |
| `npm run verify`               | about 25 s                                                                                                                                                             |
| Playwright e2e                 | 1 test (import → study → backup → wipe → restore), Chromium only, dev server, 5.5 s                                                                                    |
| CI                             | **none** (`.github/` does not exist; Phase 0 note: workflow creation is blocked by org content policy)                                                                 |
| Pre-PR gate / result evidence  | none                                                                                                                                                                   |
| Dexie versions / bundle schema | `DB_VERSIONS` has only v1 (two upgrade tests in `db.test.ts`); `BUNDLE_VERSION` is 2 with one inline v1 → v2 test, no schema snapshot and no per-version fixture files |

Consequence: everything is already cheap, so the work is structure rather than raw speed. The web fast loop is slow only because of
`start.test.ts`; there is no scoped loop, no production-build or multi-browser check, and no automated proof of the privacy, no-network,
sanitisation and contract rules in [AGENTS.md](../AGENTS.md).

## Where a test belongs

Test at the lowest layer that can fail for that reason. Use a browser only for what only a browser can prove.

| What you are checking                                                                                    | Layer                            | Where                                                   |
| -------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------- |
| Schemas, content parsing, question building, grading, FSRS wrapper                                       | core unit (Node)                 | `packages/core/tests`                                   |
| Dexie repositories, import/merge, backup building, queue, stats, search                                  | web unit (Node + fake-indexeddb) | `apps/web/tests/*.test.ts`                              |
| React component behaviour and rendering                                                                  | web component (jsdom)            | `apps/web/tests/*.test.tsx`                             |
| Exporter transforms, guard, throttle, redaction, CLI wiring (fakes only)                                 | export unit                      | `tools/gizmo-export/tests`                              |
| Rules that must not drift: bundle schema, Dexie upgrades, privacy, no network                            | contract and guard               | `packages/core/tests`, `apps/web/tests`, `scripts/test` |
| Real IndexedDB, downloads/uploads, keyboard and focus, XSS execution, layout, performance, cross-browser | Playwright                       | `apps/web/e2e`                                          |
| The rescue → app chain on synthetic data                                                                 | Playwright + exporter CLI        | `apps/web/e2e/rescue-to-app.spec.ts`                    |
| `./start-gizmo.sh` really boots the app                                                                  | script smoke (local only)        | inventory stage `script.start`                          |

Rules for every test:

- Offline, deterministic, synthetic data only ([AGENTS.md](../AGENTS.md)). Inject the clock and rng (ts-fsrs `now`, Playwright `page.clock`).
- A bug fix gets a regression test at the lowest layer that reproduces it. A new gate is proven to fail once (temporarily break the thing
  it guards, record that in the progress log).
- Every new question kind goes into `answerNative`/`NATIVE_KINDS` in `roundtrip.spec.ts` (the e2e asserts every native kind was asked).
- No retries locally. CI retries e2e once; a test that only passes on retry is reported as flaky and fixed or marked `test.fixme` with a
  backlog link within a day. Never skip silently.
- **Never automated, in any profile or in CI:** the live Gizmo steps (`export:login`, `export:recon`, `export:run`, `export:media`). They
  need your session, a headed browser and Gizmo's terms. They stay manual ([05-gizmo-rescue.md](05-gizmo-rescue.md)).

## Profiles

| Profile                                                                                                                                | Command                            | What runs                                                                                                   | Budget            | When                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------- |
| `watch`                                                                                                                                | `npx vitest <file>` in a workspace | One file, watch mode                                                                                        | under 3 s         | While editing                                              |
| `fast`                                                                                                                                 | `npm run t`                        | Changed files only: Prettier, ESLint, `tsc` for touched workspaces, `vitest related`. No build, no browser  | 10 s              | After each change                                          |
| `area`                                                                                                                                 | `npm run t -- --area study`        | One area plus its dependents' unit tests plus that area's e2e specs (dev server)                            | 30 s              | Before moving on to the next piece                         |
| `verify`                                                                                                                               | `npm run verify`                   | Format, lint, typecheck, all unit tests, contracts, guards, build                                           | 30 s (25 s today) | Before work is "done"; CI on every PR                      |
| `smoke`                                                                                                                                | `npm run smoke`                    | `verify`, coverage floors, production-preview e2e in Chromium/mobile/Firefox/WebKit, and `./start-gizmo.sh` | about 5 min       | **Once on the final tree before opening or updating a PR** |
| `fast` and `area` print `PARTIAL: not regression evidence`. Only an unfiltered `smoke` on an unchanged tree counts as pre-PR evidence. |

### Area map (initial; the inventory is the source of truth)

A change in `packages/core` widens to everything, because every workspace imports it. Changes elsewhere widen only as listed.

| Area            | Source                                                       | Unit tests                            | e2e specs                                   | Also run                                    |
| --------------- | ------------------------------------------------------------ | ------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| `core`          | `packages/core/src`                                          | `packages/core/tests`                 | all                                         | everything (same as `verify`)               |
| `export`        | `tools/gizmo-export/src`, its fixtures                       | `tools/gizmo-export/tests`            | `rescue-to-app`                             | none (nothing imports it)                   |
| `db`            | `apps/web/src/db`                                            | `db`, `persist`, `scale`              | `migration`, `persistence`                  | `import-export`, `study`, `stats`, `search` |
| `import-export` | `apps/web/src/features/importExport`                         | `importExport`, `backupBanner`        | `roundtrip`, `import-edge`, `rescue-to-app` | none                                        |
| `study`         | `apps/web/src/features/study`                                | `study`, `studySession`               | `study-keyboard`, `roundtrip`               | none                                        |
| `cards`         | `apps/web/src/features/cards`, `features/decks`              | `editing`, `cardEditor`, `deckPages`  | `first-run`                                 | `search`                                    |
| `search`        | `apps/web/src/features/search`                               | `search`, `searchPage`, `quickSearch` | `search`                                    | none                                        |
| `stats`         | `apps/web/src/features/stats`                                | `stats`                               | `study-keyboard`                            | none                                        |
| `gems`          | `apps/web/src/features/gems`, `features/study/hints.ts`      | `gems`, `studySession`                | `gems`, `streak`                            | none                                        |
| `content`       | `apps/web/src/lib/markdown.ts`, `components/Markdown.tsx`    | `markdown`, `markdownComponent`       | `security`                                  | `cards`, `study`, `search` (they render it) |
| `shell`         | `apps/web/src/components`, `routes.tsx`, `features/settings` | `errorBoundary`                       | `first-run`, `a11y`, `persistence`          | `search` (the top bar hosts its box)        |
| `start`         | `./start-gizmo.sh`                                           | `start`                               | none                                        | `script.start` stage                        |
| `history`       | `apps/web/src/features/history`                              | `history`, `historyPage`              | `history`, `mobile`                         | none (`study` and `db` widen to it)         |

Slow files (`start.test.ts`, `scale.test.ts`) are tagged `slow`: excluded from `fast`, run by `area start`/`area db` and by `verify`.

## Commands (target interface)

```text
npm run t                         # fast: changed files only
npm run t -- --area study         # area profile (add --e2e to include that area's specs)
npm run t -- core|web|export      # all unit tests of one workspace
npm run verify                    # unchanged name and meaning; now driven by the same inventory
npm run smoke                     # full pre-PR gate
npm run smoke -- --list           # stage IDs, tiers, estimates; runs nothing
npm run smoke -- --only 'browser.*'      # filtered run, labelled PARTIAL
npm run smoke -- --from <stage-id>       # resume after a failure, labelled PARTIAL
npm run smoke -- --keep-going            # run every stage, list all failures at the end
npm run smoke -- -v | -d                 # stream stage output | timings, paths and log tails on stderr
npm run smoke:check               # is the last full run valid for exactly this worktree?
npm run test:e2e -- e2e/<spec>    # unchanged: one spec against the dev server (reused if running)
E2E_TARGET=preview npm run test:e2e   # the production build on port 4173 (always rebuilt, never a reused server)
E2E_BROWSERS=cross npm run test:e2e   # also Firefox and WebKit, `@core` specs only (`./bootstrap --cross`)
npm run test:e2e -- --grep @harness   # the harness self-tests: prove the console and network guards fail a test
```

Help follows the repo convention already used by [`start`](../start-gizmo.sh): `-h` is one compact page (Usage, coloured title, QUICK START,
OPTIONS, footer `-h --full`), `-h --full` adds details, troubleshooting and exit status; colour only on a terminal and never with
`NO_COLOR`; help has no side effects and needs no setup. A failing stage says "re-run with `-debug`"; `-debug` never prints card text,
tokens, cookies or auth headers ([redact.ts](../tools/gizmo-export/src/redact.ts) rules apply to logs too).

An optional `./smoke` Bash wrapper mirrors `./start-gizmo.sh` (nvm Node selection, then `npm run smoke`). `npm run smoke` must work without it.

## Full smoke: stage inventory

Stage IDs are stable and map to rerun commands. Times are baseline measurements where known, otherwise **estimates** to be replaced in T0/T8.
"CI" says where the stage also runs: `pr` (every PR). Smoke-only stages are local.

| Stage ID                 | Checks                                                                                                                                                                                      | Time   | CI               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------- |
| `preflight`              | Node matches `.nvmrc`; deps installed; Playwright browsers present (prints the install command, never installs); ports 5173/4173 free                                                       | 1 s    | pr               |
| `static.format`          | `prettier --check .`                                                                                                                                                                        | 1.4 s  | pr               |
| `static.lint`            | `eslint .`                                                                                                                                                                                  | 1.9 s  | pr               |
| `static.typecheck`       | `tsc --noEmit` in every workspace                                                                                                                                                           | 3.8 s  | pr               |
| `static.docs-links`      | Relative links in `README.md`, `docs/`, `diagrams/` resolve                                                                                                                                 | 1 s    | pr               |
| `unit.core`              | `packages/core` Vitest, includes contracts below                                                                                                                                            | 1 s    | pr               |
| `unit.export`            | `tools/gizmo-export` Vitest (guard, redaction, normalise, CLI, all with fakes)                                                                                                              | 1 s    | pr               |
| `unit.web`               | `apps/web` Vitest including `start` and `scale`                                                                                                                                             | 12 s   | pr               |
| `contract.bundle-schema` | `ExportBundle` JSON Schema equals the committed snapshot for `BUNDLE_VERSION`; every older version has a fixture that migrates and passes `parseBundle` + `checkBundleIntegrity`            | 1 s    | pr               |
| `contract.dexie-upgrade` | For every `DB_VERSIONS` entry n above 1: seed a database at n−1, reopen with all versions, rows and indexes survive                                                                         | 1 s    | pr               |
| `contract.i18n`          | Every language file in `apps/web/src/i18n/locales` is a subset of English: same `{{placeholders}}` and tags, every plural form the language needs; `untranslated.json` equals the real gaps | 1 s    | pr               |
| `guard.privacy-paths`    | `git ls-files` shows nothing under `data/raw`, `data/media`, `data/pdf`, `data/.browser-profile`, `data/.run`                                                                               | 1 s    | pr               |
| `guard.secrets`          | Tracked text files contain no tokens, cookies, auth headers, JWTs or API keys (allowlist only via an explicit inline marker)                                                                | 1 s    | pr               |
| `guard.data-valid`       | Every tracked `data/bundles/*.json` and `data/backups/*.json` passes `parseBundle` and the redaction check; no-op until one exists                                                          | 1 s    | pr               |
| `guard.no-network-src`   | No `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon` in `apps/web/src` or `packages/core/src` (none today)                                                              | 1 s    | pr               |
| `build.app`              | `npm run build`                                                                                                                                                                             | 2.5 s  | pr               |
| `guard.no-network-dist`  | No unexpected `http(s)://` host in `apps/web/dist` (allowlist: XML/SVG/MathML namespaces)                                                                                                   | 1 s    | pr               |
| `guard.bundle-size`      | `dist` JS+CSS stays within baseline + 15 % (set in T4 from the measured value)                                                                                                              | 1 s    | pr               |
| `coverage.web`           | Web Vitest V8 coverage with floors of 77 lines / 76 statements / 73 functions / 69 branches                                                                                                 | ~60 s  | local smoke only |
| `browser.e2e`            | All Playwright specs against `vite preview` in Chromium/mobile; `@core` also runs on Firefox and WebKit                                                                                     | ~150 s | local smoke only |
| `script.start`           | `./start-gizmo.sh` boots on an isolated port and the owned process group is stopped after the app answers                                                                                   | ~3 s   | local only       |

The measured local `smoke`: about 5 minutes. It runs only on demand before a PR and is never scheduled in GitHub Actions.

### Browser specs (`apps/web/e2e`)

Each spec uses the shared fixtures from T5: a console/page-error guard, a **network guard** that aborts and fails on any non-same-origin
request, and helpers for UI import and reading the Settings counts. Each test gets a fresh browser context, so IndexedDB is isolated.

| Spec                            | Proves                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `roundtrip.spec.ts` (exists)    | Import, idempotent re-import, study every native kind, backup, wipe, restore, counts identical. Move onto the shared fixtures; keep the v1 fixture on purpose (exercises `migrateBundle`)                                                                                                                             |
| `first-run.spec.ts` (done)      | Empty state has no errors; create folder, deck and a card of every editable type (Q&A, fill-the-blanks with the highlight editor, and the B1 types); reload and everything is still there                                                                                                                             |
| `study-keyboard.spec.ts` (done) | A whole session by keyboard only (Space, 1–4, Enter, Escape), switching question style mid-session, summary, stats and streak update                                                                                                                                                                                  |
| `search.spec.ts` (done)         | Search finds decks, subdecks and cards with where they live and the matched words marked; ignores emoji and accents; marks archived decks; searches inside one folder (Back keeps results, links widen it); works from the top bar, `/` and Ctrl+K; follows an edit made in another tab                               |
| `import-edge.spec.ts` (done)    | Invalid or truncated bundle is rejected with a readable message and writes nothing; v1 bundle migrates; merge import never duplicates                                                                                                                                                                                 |
| `security.spec.ts` (done)       | A synthetic bundle full of XSS payloads (`<img onerror>`, `<script>`, `javascript:` links, SVG script, KaTeX `\href`) renders in lists, study and search with no script run, no dialog, no live handler attributes                                                                                                    |
| `persistence.spec.ts`           | Settings shows the persistence status; with `page.clock` the backup banner appears after 7 days and clears after a backup; the app is served on the fixed origin                                                                                                                                                      |
| `migration.spec.ts` (done)      | A pre-existing v1 IndexedDB database, seeded with the raw IndexedDB API before the app loads, opens with its data intact (stays valid as versions are added)                                                                                                                                                          |
| `shell.spec.ts` (done)          | Studyfox shell: light is the default, dark and Match my device persist and follow the device; every unbuilt item (sidebar, top bar, Home) leads to the in-progress page with GitHub links; Add opens New deck; Home file import, Jump back in, search prompt and sidebar tree; phone menu                             |
| `history.spec.ts` (done)        | Study a deck with one miss, find the session under Today, open it answer by answer, restudy the miss (the session then has none left), trouble cards, a card's history dialog from the deck page                                                                                                                      |
| `deck-tree.spec.ts` (done)      | Subdecks keep Gizmo's order (not alphabetical), an empty subdeck shows with a disabled Study deck, a deck with subdecks lists its own cards after them and studies its whole subtree as flashcards; the profile's Stats and Decks tabs                                                                                |
| `pages.spec.ts` (done)          | Builds with `VITE_BASE=/studyfox/` and serves it like GitHub Pages (404 fallback): opens under the sub-address, keeps links inside it, deep link and reload work, logo loads; after one visit the offline service worker lets the app open, reload and navigate with the network off                                  |
| `mobile.spec.ts` (done)         | `@mobile`, runs in the `mobile` Playwright project (Pixel 7, touch): no sideways scroll and 44 px controls on every page, 16 px fields, full-screen card dialog, a study session answered by taps with no banners and the action bar on screen, manifest and icons                                                    |
| `rescue-to-app.spec.ts`         | The exporter CLI normalises and verifies `tools/gizmo-export/fixtures/raw-run` into a temp directory (never `data/`), the app imports that bundle, counts match                                                                                                                                                       |
| `a11y.spec.ts`                  | axe-core finds no serious or critical issue on every route in empty and populated states; dialogs trap focus and close on Escape                                                                                                                                                                                      |
| `auto-backup.spec.ts` (done)    | Chromium, with `context.clock` and a stand-in folder: a set appears by itself after opening, then after a study session; opening a day later in two tabs writes one set; permission lapsing pauses it until Reconnect; the off switch and interval persist; a deleted folder shows why the backup failed and recovers |
| `scale.spec.ts` (done)          | Chromium only: 2,200 synthetic cards import, list, search, back up and restore, each step within 1.5 s (about 3× the measured baseline, with headroom for CI runners); timings and bundle size are attached as `scale-timings.json`                                                                                   |

Remote `https` images are blocked ([B5d](../backlog/done/B05-data-integrity-gaps.md), done): only `media:` images render and the page policy
(`img-src 'self' blob:`) backs it up. [local-images.spec.ts](../apps/web/e2e/local-images.spec.ts) already asserts that a remote image is
replaced by a placeholder and never requested, and that the policy blocks one injected into the DOM. The network guard stays strict (any
non-same-origin request fails the test), so this spec and the guard agree.

When B3 (print) lands, add a Chromium `page.pdf()` check. Each later backlog item adds its own e2e to the matching spec.

## Fast loop design

- **Changed set:** `git diff --name-only HEAD` plus untracked files, or `--since <ref>`.
- **Format and lint** only the changed files that Prettier/ESLint handle (`eslint --cache`, cache under `.smoke/cache`).
- **Typecheck** the workspaces that contain a changed file; a changed `packages/core` file typechecks every workspace.
- **Unit:** `vitest related --run <changed files>` inside each touched workspace, excluding `slow` files unless they changed. `./start-gizmo.sh`
  changes add `start.test.ts` explicitly (it is not in any module graph).
- **Environment split (measure first):** only `*.test.tsx` need jsdom. Move the pure-logic web tests to the Node environment (Vitest
  `projects`) and keep the change only if the measured saving is real; jsdom environment plus setup were 43 % of the summed web test time on
  2026-11-29.
- **e2e while developing:** `npm run test:e2e -- e2e/<spec>` against the dev server (reused if already running). `--headed` and `--ui` stay
  manual debugging aids and are never used by `smoke`.
- No git hooks by default. A hook is an open question below.

## Runner design

- **Node/TypeScript** run with `tsx` (already a dev dependency), arguments via `node:util` `parseArgs`: no new dependency, and it makes
  `verify` Bash-free, which is part of [B10](../backlog/to-do/B10-native-windows-support.md). Retire
  `scripts/verify-all.sh` once `npm run verify` runs through it (update [README.md](../README.md), [AGENTS.md](../AGENTS.md)).
- **Inventory:** one declarative file (for example `scripts/test/inventory.ts`) is the source for profiles, areas and CI selection. Each
  stage has: ID, command and cwd, area(s), tier, source globs it depends on, profiles, CI membership, estimate, `slow`/`local-only` flags,
  and whether it can continue after failure.
- **Output:** one line per stage (`PASS static.lint 1.9s`), nothing else on success. Logs go to `.smoke/logs/<time>/<stage-id>.log` plus
  `stages.jsonl`; the newest 10 runs are kept. On failure: the log tail (60 lines), the log path, and three rerun commands (stage only,
  `--only`, `--from`). `.smoke/` is gitignored and added to the Prettier and ESLint ignores.
- **Fail-fast by default;** `--keep-going` for diagnosis and CI.
- **Processes:** smoke allocates an unused production-preview port and the start stage allocates another. Both stop only the processes
  they started, including on Ctrl-C; there are no name-based kills.
- **Result marker** `.smoke/result.json`: status, profile, full/partial flag, SHA-256 worktree fingerprint, stage count and timestamp. The
  fingerprint covers every tracked and unignored-untracked path, including content and file mode.
- **`smoke:check`** exits 0 only if the marker records a successful full run whose fingerprint still equals the worktree. It prints only
  local evidence and never posts anywhere. Filtered `--only` or `--from` runs are labelled partial and do not replace evidence.

## GitHub Actions plan

> **Status:** [ci.yml](../.github/workflows/ci.yml) (B17 A1) runs the inexpensive PR gate. Full smoke is local-only and is not scheduled:
> coverage, Firefox/WebKit and the real start check must not consume Actions minutes. See
> [GitHub Actions minutes](09-github-pages.md#github-actions-minutes).

### What runs where

| Check                                        | `fast`  | `verify` | `smoke` | CI on PR |
| -------------------------------------------- | :-----: | :------: | :-----: | :------: |
| Format, lint, typecheck                      | changed |   all    |   all   |   all    |
| Unit tests                                   | related |   all    |   all   |   all    |
| Contracts and guards                         |         |   all    |   all   |   all    |
| Production build and size/network guard      |         |  build   |   all   |   all    |
| e2e, Chromium/mobile production preview      |         |          |   all   |   all    |
| e2e, Firefox + WebKit                        |         |          |   all   |          |
| Coverage, a11y and local start               |         |          |   all   |          |
| **Live Gizmo steps (login, recon, extract)** |  never  |  never   |  never  |  never   |

### Workflows

| File                                | Trigger                              | Jobs                                                                                                                            |
| ----------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml`          | `pull_request` (not drafts), by hand | `verify` (`npm ci`, `npm run verify`, guards), then `e2e` (Chromium and mobile against the production build, report on failure) |
| `.github/dependabot.yml` (optional) | weekly                               | npm and github-actions updates, grouped                                                                                         |

Hardening, all required:

- `permissions: contents: read` at workflow level; add more per job only when needed. `pull_request`, never `pull_request_target`; no
  secrets are needed anywhere.
- Pin every third-party action to a full commit SHA (comment the version), resolved at implementation time; Dependabot keeps them current.
- `concurrency` cancels superseded runs per PR. `timeout-minutes` on every job. `actions/checkout` with `persist-credentials: false`.
- No `push` to `main` in `ci.yml`: the [Pages workflow](../.github/workflows/pages.yml) already runs `npm run verify` before every deploy.
  Draft PRs are skipped and `e2e` needs `verify`, so a failing or unfinished PR uses as few minutes as possible.
- Node from `node-version-file: .nvmrc`, `cache: npm`, `npm ci`.
- Ubuntu runners only (macOS minutes are 10× more expensive on private repos). The repository is public, so standard runners are free.
  `npm run actions:usage` reports this month's minutes per workflow; do not add a scheduled full-smoke job.
- Playwright: `npx playwright install --with-deps chromium`; `CI=1` selects `retries: 1`, the
  `github` plus `html` reporters and a few parallel workers once isolation is shown (T7).
- Local setup: `./bootstrap` installs all three browser builds, and `./bootstrap --check` distinguishes a new install, an
  outdated marker, an incomplete browser and missing Linux libraries. The shell logic is mocked on macOS and Linux shapes;
  native Linux additionally launches Chromium, Firefox and WebKit after checking the shared libraries.
  `./scripts/bootstrap/docker-smoke` is the clean Debian container check for that last boundary. Docker is not a runtime
  dependency: it is only the disposable clean-host fallback when the native host is unsupported or hard to reproduce.
- Artifacts are Playwright reports and traces from **synthetic** fixtures only; nothing from `data/` is ever uploaded.
- After the first green runs, make `verify` and `e2e` required checks on `main` (branch protection or rulesets on a private repo may need a
  paid plan; see open questions).

The real [ci.yml](../.github/workflows/ci.yml) is the reference. `CI=true` selects `retries: 1` and the HTML report in [playwright.config.ts](../apps/web/playwright.config.ts), and
`E2E_TARGET=preview` tests the production build; it rebuilds and never reuses a server, so it needs no extra setup.

## Delivery slices

Each slice is small enough to review alone and keeps `npm run verify` green. Do them in order unless the dependency column says otherwise.
Sizes: S a few files, M a feature with tests, L a new subsystem.

| Slice       | What                                                                                                                                                                                                                                | Size | Needs  | Exit evidence                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| T0          | Baseline and inventory. Table above is done; remaining: run `verify` and `test:e2e` 10× each to spot flakes, record Firefox/WebKit install size                                                                                     | S    | none   | Flake counts and sizes in the progress log                                                                             |
| T1 / B17 A1 | Minimal CI: add `ci.yml` as it is today (`verify`, Chromium `test:e2e`), required checks if the plan allows                                                                                                                         | S    | B11 T2 | A PR shows both checks green and a red run on a deliberately broken commit                                             |
| T2          | Runner skeleton and inventory: stages, logs, `--list/--only/--from/--keep-going/-v/-d/-h`, `npm run verify` through it, `.smoke/` ignores; retire `verify-all.sh`                                                                   | M    | T0     | `verify` output equivalent to today; a failing stage prints log tail and rerun commands; `--list` works                |
| T3          | Fast and area loops: `npm run t`, area map, `slow` tagging of `start.test.ts` and `scale.test.ts`, jsdom→Node split if it pays, `test:watch`                                                                                        | M    | T2     | `npm run t` under 10 s on a typical edit, measured; area run matches the map; AGENTS.md "Stack and commands" updated   |
| T4          | Contracts and guards: bundle-schema snapshot plus per-version fixtures, generic Dexie upgrade test, `privacy-paths`, `secrets`, `data-valid`, `no-network-src/dist`, `bundle-size`, `docs-links`                                    | M    | T2     | Each guard has a negative test (a temp tree that violates it) and fails when the rule is broken once by hand           |
| T5          | Browser harness: shared fixtures (console and network guards, import and counts helpers), `E2E_TARGET=preview` on port 4173, `retries`/reporters by `CI`, tags, Firefox/WebKit as opt-in projects, `roundtrip` moved onto it        | M    | T2     | `roundtrip` passes on dev and preview; network guard fails when a remote request is injected                           |
| T6          | Browser specs, one PR each: `first-run`, `study-keyboard`, `search`, `import-edge`, `security`, `persistence`, `migration`, `rescue-to-app`, `a11y`                                                                                 | L    | T5     | Each spec green on Chromium; `security` fails when the sanitiser is bypassed; `rescue-to-app` leaves `data/` untouched |
| T7          | Scale and cross-browser: `scale.spec`, budgets from measured baseline, `@core` on Firefox/WebKit, parallel workers once isolation is shown                                                                                          | M    | T6     | Three consecutive green runs on each browser; budgets recorded with the measured baseline                              |
| T8          | Smoke profile and evidence: `npm run smoke`, `script.start`, worktree fingerprint, `smoke:check`, timing history, optional `./smoke`, docs ([README.md](../README.md), [AGENTS.md](../AGENTS.md) "run `npm run smoke` before a PR") | M    | T4, T7 | Full run on a clean tree passes and `smoke:check` is green; editing a file turns it red; a `--skip` run is rejected    |
| T9 / B17 A2 | Intentionally not planned: keep full smoke and Firefox/WebKit local, preserve free Actions minutes                                                                                                                                  | S    | none   | No scheduled workflow; local `smoke:check` is the evidence                                                             |
| T10         | Optional coverage: `@vitest/coverage-v8`, thresholds set at baseline minus 2 points in CI only, ratchet up                                                                                                                          | S    | T2     | Threshold failure shown once, then green                                                                               |

B17 A1 (test-plan T1) can be done independently as soon as B11 T2 merges: it gives CI today. B11 T3 delivers the quick loop; B11 T8
delivers the full smoke. B11 T6 specs can interleave with feature work, since each feature PR adds its e2e anyway.

## Guardrails

- Do not delete or skip tests to make a profile pass; do not call a `fast`, `area`, filtered or skipped run regression evidence.
- Smoke is always headless and quiet. No audio, no visible windows, no `--headed`.
- No network from any test except the local app and the local preview server. No live Gizmo.
- Keep stateful tests serial until their isolation is demonstrated; parallelise only isolated browser contexts.
- Tests and logs contain synthetic data only; logs never include card text, tokens, cookies or auth headers.
- Do not change the `ExportBundle` contract or Dexie schema as part of this work; T4 only adds the tests that enforce the existing rules.
- Do not post PR or Jira summaries from the runner; `smoke:check` prints locally only.
- Do not commit or push as part of this plan without explicit approval.

## Decisions taken in this plan (change if you disagree)

1. Runner is Node/TypeScript, not Bash, to line up with B10 and avoid a second language for tests.
2. dariamin's "native" tier maps to the **real-browser** tier here. It is headless, so no skip switches are needed; the only honest skip is
   `--skip`, which invalidates the evidence.
3. Chromium/mobile are required on every PR. Firefox and WebKit are local smoke targets. The primary target is
   Chromium on a PC, but the Firefox/WebKit run is the only automated check of the no-File-System-Access fallback.
4. e2e during development uses the dev server; smoke and CI use the production build via `vite preview`.
5. Budgets (scale, bundle size, `fast`) are set from measured baselines, not guessed.

## Open questions

- Does your GitHub plan allow required status checks on `main` for a private repo?
- a11y strictness: fail on serious and critical only (the plan), or on every axe finding?
- Should Firefox/WebKit ever block a PR, or stay informational?
- Add a pre-push hook that runs `npm run t`? Default no.
- Should B3 (print) add `page.pdf()` to the smoke, which is Chromium-only?

## Acceptance checklist

- [x] CI runs `verify` and Chromium e2e on every PR (B17 A1 / T1)
- [x] Every verify stage has a stable ID, classification and a rerun command (T2; the smoke-only stages arrive with T5–T8)
- [x] `npm run t` finishes in under 10 s on a typical change and never builds or opens a browser (T3)
- [x] Bundle-schema and Dexie-upgrade contracts fail when the rules in AGENTS.md are broken (T4)
- [x] The network and console guards fail a test when deliberately broken (T5; shown red once by hand and kept as `harness.spec.ts`)
- [x] The sanitiser check fails when deliberately broken (T6 `security.spec.ts`)
- [x] Round trip, keyboard study, search, import edge cases, XSS, persistence, migration, rescue→app and a11y run in a real browser (T6)
- [x] 2,200-card browser-scale budget is covered (T7 `scale.spec.ts`; Firefox/WebKit fallback and cross-browser data flows are covered in `browser.e2e`)
- [x] `npm run smoke` passes and `smoke:check` ties the result to that exact tree (T8)
- [x] Full smoke remains local-only; no weekly CI is configured (B17 A2 / T9 is not planned)
- [x] Docs, README and AGENTS.md describe the implemented profiles

## Progress log

Add one dated entry per slice: owner, start, blocker, next action, evidence.

### 2026-11-30: B17 A1 prepared; B11 T2, T3, T4 implemented

Branch `feat/test-tiers-b11`. Next action: you add `.github/workflows/ci.yml` from the skeleton above, then T0 (flake runs) and T5.

- **B17 A1 / T1:** the skeleton above is pinned and matches today's commands. Pick-up details now live in
  [B17](../backlog/done/B17-github-actions-ci.md). Not added: Copilot could not create `.github/workflows/**` then.
  [playwright.config.ts](../apps/web/playwright.config.ts) now retries once and writes the HTML report when `CI` is set (this was planned for T5).
  `CI=true` e2e passes (6 specs, 14 s) on a spare port. Evidence still owed by you: a PR with both checks green, and one deliberately red run.
- **T2:** [scripts/test/](../scripts/test) holds the inventory ([inventory.ts](../scripts/test/inventory.ts)), runner and `npm run verify`
  (18 stages, about 28 s). It supports `--list`, `--only`, `--from`, `--keep-going`, `-v`, `-d`/`-debug`, `-h [--full]`. Logs go to
  `.smoke/logs/<time>/<stage>.log` (newest 10 runs, gitignored and ignored by Prettier and ESLint). A failure prints the log tail, the log path
  and three rerun commands. `scripts/verify-all.sh` is gone. Not yet there: `--profile`, the result marker and `smoke:check` (T8).
- **T3:** `npm run t` (changed files: Prettier, ESLint, `tsc` per touched workspace, `vitest related`; core changes widen to every workspace),
  `npm run t -- --area <name> [--e2e]`, `npm run t -- core|web|export|scripts`, `npm run t -- --list`. Slow tests (`start`, `scale`) are
  excluded from the fast loop. Measured: a one-file web change about 3 s; `--area study` 2.8 s; `--area db` 4.4 s; a change that touches all four
  workspaces about 10 s (most of it the script tests). The jsdom to Node split was not needed. Area specs that do not exist yet (T6) are not
  listed; add them to the inventory with each spec. `--e2e` warns when something already listens on port 5173.
- **T4:** contracts `packages/core/tests/contracts` (JSON Schema snapshot per `BUNDLE_VERSION`, fixtures for versions 1 to 3 that must
  upgrade, parse and pass the integrity check) and `apps/web/tests/contracts` (every `DB_VERSIONS` entry opens on the previous version's database
  with rows and indexes intact; a new table needs a sample row). Guards under [scripts/test/guards](../scripts/test/guards): `privacy-paths`,
  `secrets` (allow a synthetic value with `guard:allow-secret` on its line or the line above), `data-valid`, `no-network-src`,
  `no-network-dist` (explicit allowlist of inert library URLs), `bundle-size` (baseline in `scripts/test/baselines.json`, +15 %; refresh with
  `npx tsx scripts/test/guard.ts bundle-size --update`), `docs-links` (every tracked `.md`). Each guard has a negative unit test on a temporary git
  repository, and each was also broken by hand once on the real tree and failed as intended: schema field added without a bump; bump without
  fixture or snapshot; a Dexie upgrade that clears `cards`; `data/raw` tracked; a JWT-shaped string; `fetch` in app source; a broken doc link; an invalid
  bundle in `data/bundles`; a remote host in `dist`; a size baseline lowered.
  The secrets guard flagged one synthetic JWT in `redact.test.ts`; it carries the allow marker.

### 2026-11-30: T0 baseline and T5 browser harness

Branch `feat/browser-harness-b11-t5` (from `origin/main` after PR #6 merged). Next action: the remaining T6 specs, one PR each, then B17 A1
(you add the workflow file) and T7.

- **T0 flake check (Node 26.12.1, this Mac, clean `origin/main` copy):** `npm run verify` 10 of 10 green, 29 to 39 s each (the first was cold).
  `CI=true npm run test:e2e` 10 of 10 green, 15 s each, none passed only on retry. No flake found. Firefox 1572 downloads as a 108 MB zip and WebKit
  2388 as an 82 MB zip (Chromium plus headless shell are 583 MB on disk here). `./bootstrap` therefore installs all three by default;
  `E2E_BROWSERS=cross` remains opt-in for test time, not browser installation.
- **T5:** [e2e/support/test.ts](../apps/web/e2e/support/test.ts) is the one `test` every spec imports. Two auto guards run on every test: a console
  guard (uncaught page error or `console.error`) and a network guard (a request to any origin but the app's own is aborted and fails the test;
  `allowedProblems` lets a spec declare an expected console message, `fsAccess` keeps the real pickers). Each test has a fresh context. Helpers in
  [e2e/support/app.ts](../apps/web/e2e/support/app.ts): fixture path and parsed bundle, `readCounts`, `openImportDialog`, `importBundleThroughUi`.
  [playwright.config.ts](../apps/web/playwright.config.ts): `E2E_TARGET=preview` serves the production build on port 4173 (rebuilt, never a reused
  server), `E2E_BROWSERS=cross` adds Firefox and WebKit for `@core` specs only. All three existing specs moved onto the harness; `roundtrip` is
  tagged `@core`; the CSP spec declares its expected console message.
  [harness.spec.ts](../apps/web/e2e/harness.spec.ts) proves each guard fails a test (`test.fail`) and stays quiet otherwise. Shown red once by hand:
  with `test.fail()` removed, all four guard cases failed with the intended message. Evidence: 12 passed on the dev server (20 s) and 12 passed on
  `E2E_TARGET=preview` (13 s). The first installed cross-browser run passed Chromium and Firefox's `@core` round trip; WebKit exposed an existing
  IndexedDB `Blob` write failure (`UnknownError: Error preparing Blob/File data to be stored in object store`), which remained a T7 acceptance
  item rather than being masked as a bootstrap failure. Fixed in PR #42: image bytes are now stored as `ArrayBuffer`.
- **Also:** the stale "remote images still load" paragraph in this plan is fixed (B5d is done; `local-images.spec.ts` covers it), and the B12
  backup plan now records what the Minecraft game (`gry-darka`, `tools`) does for backup and restore.

### 2026-11-30: T6 first slice, `first-run` and `import-edge`

Branch `test/b11-t6-browser-specs` (own worktree off `origin/main`), PR #9. Remaining T6 specs: `study-keyboard`, `search`, `security`, `persistence`,
`migration`, `rescue-to-app`, `a11y`.

- [first-run.spec.ts](../apps/web/e2e/first-run.spec.ts): the empty state; a folder, a deck in it, then a card of every editable type (Q&A and
  fill-the-blanks through the real Highlight button, then the four native types); reload, home and a fresh deck URL still show everything; and a
  fill-the-blanks card is studied as a blank and accepts its answer.
- [import-edge.spec.ts](../apps/web/e2e/import-edge.spec.ts): five unusable files (truncated JSON, plain text, wrong shape, a newer bundle version,
  a card with a missing deck) each give the readable "cannot be imported" alert, leave Import disabled and store nothing; a rejected file can be
  followed by a good one; the v1 fixture is migrated and imported in full; overlapping files (one deck, then everything, then everything again) add
  only what is missing.
- **Evidence:** 10 tests passed three times in a row with `E2E_TARGET=preview` (about 10 s). Shown red once by hand: with the integrity check in
  `validateBundle` disabled, the missing-deck case failed. The area map now runs `first-run` for `cards` and `shell` and `import-edge` for
  `import-export`.
- **Gotcha:** the default dev-server run reuses whatever already listens on port 5173, so with `./start-gizmo.sh` running in another checkout it silently tests
  that checkout's code (the network guard caught the other app's dev-service call). Use `E2E_TARGET=preview` from a worktree.

### 2026-11-30: T6 second slice, `security`

Branch `test/b11-t6-security` (own worktree off `origin/main`), PR #10. Remaining T6 specs: `study-keyboard`, `search`, `persistence`, `migration`,
`rescue-to-app`, `a11y`.

- [security.spec.ts](../apps/web/e2e/security.spec.ts) imports a synthetic bundle in which a deck title and description and every text field of one
  card per type (Q&A, fill-the-blanks, true/false, multi-select, order, match) carry eleven payloads: `<img onerror>`, `<script>`, `javascript:` links
  in Markdown and raw HTML, an SVG with `onload` and a script, a KaTeX `\href`, a mutation-XSS `<math>` chain, an `<iframe srcdoc>`, a `<form>` with an
  autofocus input, a fixed-position overlay with `onclick`, and `<details ontoggle>`. Three tests look at the home page, deck list, editor preview
  and search; every card studied as a flashcard, front and back; and every question kind in mixed style, before and after answering.
- "Inert" means no script-capable element, event-handler attribute, `javascript:` URL or positioned or `url()` style inside any rendered `.md`
  element, no `window.__pwned` canary and no dialog. The page's CSP does not restrict scripts, so the sanitiser is the only defence these tests exercise.
- **Evidence:** 3 tests passed three times in a row with `E2E_TARGET=preview` (about 9 s). Shown red once by hand: with `sanitizeHtml` returning its
  input unchanged, all three failed with the live `<script>`, `onerror`, `onload` and `javascript:` findings. The `content` area runs it.

### 2026-11-30: T6 third slice, `migration`

Branch `test/b11-t6-migration` (own worktree off `origin/main`), PR #11. Remaining T6 specs: `study-keyboard`, `search`, `persistence`, `rescue-to-app`, `a11y`.

- [migration.spec.ts](../apps/web/e2e/migration.spec.ts) writes a Dexie version 1 database (IndexedDB version 10, the stores and indexes the first release
  created, written out in the spec rather than imported) with the raw IndexedDB API on a blank same-origin page, so the app has not upgraded it. It
  holds a folder, a deck, three cards (Q&A, fill-the-blanks, true/false), one due schedule, one review log, an image row, three settings and an import run.
- The app then opens it: the Settings counts are unchanged, the database is at a newer version, the saved settings and the import history are still
  shown, the folder, deck and cards appear in order, and the old schedule drives study (one due, two new; a full flashcard session adds three reviews).
  Tables added after version 1 work on the upgraded database: a card is deleted and the backup lists the deletion, the surviving cards, the old
  review log and the settings.
- **Evidence:** 1 test passed three times in a row with `E2E_TARGET=preview` (about 6 s). Shown red once by hand: a version 2 upgrade that clears the
  `cards` table made it fail with 0 cards instead of 3. This complements the unit-level `contract.dexie-upgrade` stage: that one checks each version
  step on seeded rows, this one checks the shipped app on a database it did not write. When a new Dexie version is added, extend `OLD_ROWS` only if the
  old tables change; the version 1 fixture should stay.

### 2026-11-30: Studyfox shell, themes, Pages and rename

Branch `feat/studyfox-shell-themes-pages`, PR #13. Not a T6 slice, but it adds browser coverage the new screens need.

- [shell.spec.ts](../apps/web/e2e/shell.spec.ts): 20 tests: theme default and persistence (also a device that prefers dark still starts light), one test per
  unbuilt item proving it reaches the in-progress page with a GitHub "Suggest" link, the Add buttons, Home (file import, Jump back in, search prompt,
  sidebar tree) and the phone menu. The unit tests are `theme`, `comingSoon` and `recentDecks`.
- [pages.spec.ts](../apps/web/e2e/pages.spec.ts): builds for a sub-address and serves it like GitHub Pages. It found a real defect on its first run: the
  404.html copy ignored a custom output folder. The 404 status itself is logged by the browser as a console error, so the spec allows exactly that message
  and checks separately that no asset fails to load.
- New area `pages`; `shell` now also covers `features/theme`, `features/comingSoon`, `features/home` and `HomePage`.
- `guard.privacy-paths` now also rejects tracked files in `data/bundles/`, `data/backups/` and `imports_gizmo_ai/` (except placeholders), because the
  repository is public.
- Run these specs with `E2E_TARGET=preview` while `./start-gizmo.sh` is running in another checkout (port 5173 is taken).

### 2026-11-30: T6 fourth slice, `study-keyboard`

Branch `test/b11-t6-study-keyboard`, PR #15. Remaining T6 specs: `search`, `persistence`, `rescue-to-app`, `a11y`.

- [study-keyboard.spec.ts](../apps/web/e2e/study-keyboard.spec.ts) imports the fixture and studies the eight Beta fill-the-blanks cards with key presses
  only. In the default Mixed style it answers a typing question (type, Tab, Enter) or a multiple-choice one (its digit), gives a wrong answer and takes it
  back with Ctrl/Cmd+Z, then reaches **Style** with Tab, opens it with Enter, picks Flashcards by typing into the select and closes it with Escape. The
  flashcards are shown with Space and rated Again, Hard, Easy, then Good until the queue is empty. The summary's answered count, cards and accuracy,
  the home page streak (0, then 1, "extended today"), today's heatmap cell and the review-log count all match the answers the spec gave.
- **App change:** Escape closes the Style panel and returns focus to its button ([04-study-engine.md](04-study-engine.md)); before, the panel could
  only be closed with the mouse or by tabbing back to the button. A unit test in `studySession.test.tsx` covers it.
- **Evidence:** 1 test passed ten times in a row with `E2E_TARGET=preview` (about 2 s each). Mixed picks typing or multiple choice at random, so the
  repeats cover both. Shown red once by hand: with the Escape branch disabled the spec fails on the still-open panel. The first draft raced the last
  answer against the summary replacing the progress line (4 of 5 failed); it now waits for the line to change or disappear in one browser-side check,
  as `roundtrip` does. The `study` and `stats` areas run it.

### 2026-11-30: T6 fifth slice, `search`

Branch `test/b11-t6-search`, PR #21. Remaining T6 specs: `persistence`, `rescue-to-app`, `a11y`.

- [search.spec.ts](../apps/web/e2e/search.spec.ts) has two tests. The first checks the empty page (search box focused, hint), imports the fixture, and
  finds every Alpha and Beta card with "fact", each labelled with its deck and counted. A partial word (`pellu`) finds the one card and marks the whole
  stored word, the query survives a reload through `?q=`, and the result opens the card on its deck page, marked `aria-current` and scrolled into view.
  The second finds a deck by two title words (both marked) and opens it, then shows "No results" and returns to the hint when the box is cleared.
- **App change:** the plan asked for highlighted snippets, which did not exist: results were plain text from the first 140 characters. Search hits now
  carry MiniSearch's matched terms; titles and snippets mark them with `<mark>` (React text, no HTML, so `security` still holds), and a snippet whose
  match lies past the first 140 characters is cut around it. The focused card row on the deck page gets `aria-current="true"`. Unit tests in
  `search.test.ts` cover the marking, the snippet window, and prefix and fuzzy terms.
- **Evidence:** both tests passed ten times in a row with `E2E_TARGET=preview` (about 2 s each). Shown red once by hand: with highlighting disabled the
  first test fails on the missing `<mark>`. The `search` area now runs the spec (`cards` and `content` reach it through `alsoRun`).

### 2026-11-30: palettes, scenery, live weather and the Home chip

Branch `feat/appearance-palettes-scenery-weather`. Backlog [B15](../backlog/partially-done/B15-themes-and-weather-scenery.md) T2 and T3, with palettes and the chip.

- Unit: `appearance` (stored settings and corrupt data, every palette has a CSS block, palette and background reach `<html>`, `theme-color` follows the palette),
  `scenery` (`computeSky` stages, polar fallback, fixed times, the device clock, `applySky`, reduced motion, calm while studying, the controls) and `weather`
  (every weather code, place rounding, forecast validation and staleness, the store, `fetch` mocked: no request while off, only the weather host, a late answer cannot
  replace a newer place, refresh every 30 minutes and not on reload, switching off and forgetting, the approximate lookup and its failure, the scenery following the
  weather, the chip, backups never containing a place). They sit in the `shell` area.
- e2e: [shell.spec.ts](../apps/web/e2e/shell.spec.ts) picks palettes and the Scenery background and checks they survive a reload;
  [weather.spec.ts](../apps/web/e2e/weather.spec.ts) answers the three weather hosts with `page.route` (any fourth host still fails the harness guard) and checks no
  outside request while off, a typed city, the chip and its link, a reload that does not ask again, forgetting the place, the approximate lookup, and the
  fallback to the picked scene when the provider fails.
- Guards: `guard.no-network-src` allows the one marked call in `features/weather/http.ts`; `guard.no-network-dist` lists the weather hosts and attribution links.
- Not covered yet (B15 T5): a contrast audit over every palette and scene, and a performance profile of the animation.

### 2026-11-30: study history (B27)

Branch `feat/study-history`. Backlog [B27](../backlog/done/B27-study-history.md): the History placeholder becomes a real page.

- Unit: `history` (session splitting at the 30-minute gap, the 5-minute answer cap, mistakes as the last try, a session over midnight, narrowing to decks,
  loading that completes sessions cut by the window, trouble ranking, insight thresholds, calendar cells, the restudy card-list queue) and `historyPage`
  (empty state, day groups and totals, the deck and mistakes filters, session detail with card history, restudy into a study session, trouble cards).
  They sit in the new `history` area, which `study` and `db` widen to.
- e2e: [history.spec.ts](../apps/web/e2e/history.spec.ts); [mobile.spec.ts](../apps/web/e2e/mobile.spec.ts) checks the history pages fit a phone with
  44 px controls and that a day is chosen with the date picker there (the year calendar's squares are too small to tap, so on a coarse pointer they
  are a picture); [shell.spec.ts](../apps/web/e2e/shell.spec.ts) no longer lists History as a placeholder.
- Not covered yet: the year calendar's arrow keys and the insights in a browser (their logic is unit-tested).

### 2026-12-01: PR CI (B17 A1) and the Actions minutes budget

Branch `ci/actions-minutes-budget`. Added [ci.yml](../.github/workflows/ci.yml): `verify`, then `e2e` (Chromium and mobile against the
production build), on PRs only and never on drafts; superseded runs are cancelled. The Pages workflow skips backlog/docs/diagrams-only pushes and
has shorter timeouts. `npm run actions:usage` totals the month's runner minutes per workflow (unit test: `actionsUsage.test.ts` in
`unit.scripts`). Budget and reasoning: [GitHub Actions minutes](09-github-pages.md#github-actions-minutes). Full smoke was later implemented
locally; scheduled smoke (A2) is not planned because it would consume unnecessary hosted minutes.

### 2026-12-25: T7 browser-scale budget (B11 done)

Branch `test/b11-t7-scale`, PR #48. [scale.spec.ts](../apps/web/e2e/scale.spec.ts) builds a 2,200-card synthetic bundle in Node (3 folders of
10 decks plus 10 loose decks, 55 cards each, 1 in 5 fill-the-blanks, a schedule and a review on every fourth card) and drives the real UI in
desktop Chromium: import preview and write, My decks, a deck's first page of 50 and Show more, a first search that builds the index and a
second that reuses it, Export backup, then a wipe and a replace-restore whose counts must equal the backup's. It joins the `db`,
`import-export` and `search` areas; like every desktop spec, CI's Chromium e2e and the smoke `browser.e2e` stage run it.

- **Baseline** (Apple M5 Pro, production preview, slowest of seven runs, ms): import preview 202, import write 319, My decks 208, open deck 145,
  first search 339, next search 300, backup 158, restore preview 47, restore write 236. With Chromium's CPU throttled 4× as a stand-in for a
  hosted runner, the slowest step was 611 ms.
- **Budget:** every step under 1.5 s: about 3× the slowest local step, with headroom for CI; a quadratic slip at this size costs seconds. One
  budget keeps it simple, because Playwright's polling (100/250/500 ms) already blurs differences between steps this short.
- **Size:** the bundle is 1.18 MB and the backup 1.18 MB without images; B12's retention decision records it.
- **Evidence:** three consecutive green runs, then one deliberately red run with the budget cut to 100 ms, which failed and named each slow step.
  WebKit's `Blob` failure was already fixed in PR #42. Parallel Playwright workers stay at one: the suite is short enough that isolation work
  would not pay yet.
