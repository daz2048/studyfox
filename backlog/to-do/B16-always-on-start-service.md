# B16 — Always-on start service: survives the terminal, watches files, restarts with a notice

**Status:** To do · V1–V7 built; V8–V10 open · **Priority:** P2 · **Size:** M · **Depends on:** none · **Related:** [B13](B13-import-automation.md) (reads the same `data/` files from inside the app), [B12](../partially-done/B12-automatic-backups-and-restore-safety.md), [B10](B10-native-windows-support.md) (the service is Bash-launched, Node-run), [B11](../partially-done/B11-test-tiers-and-full-smoke-gate.md) (`script.start` stage)

**Pick-up contract.** Read [AGENTS.md](../../AGENTS.md). No `ExportBundle` or Dexie change. `npm run verify` stays green. Never commit or push without
explicit approval. The service is a **local developer convenience**: nothing in it ships in the production build.

## Goal

`./start-gizmo.sh` used to run Vite in the foreground: closing the terminal killed the app, a changed `package.json` or Vite config needed a manual stop and
start, and nothing told you when a new Gizmo export landed in `data/`. Make `./start-gizmo.sh` a small **background service** that:

1. keeps running when the terminal is closed;
2. watches the repository and restarts the dev server only when a change needs it (new dependency, new config), so a new feature is picked up
   without you remembering to;
3. notices **new or changed card files** (`data/bundles`, `data/backups`) and says so in the app;
4. gives a **one-minute notice in the web UI** before any automatic restart, with **Restart now** and **Skip**;
5. logs enough to explain every decision afterwards, with `--verbose` and `-debug` for more.

## What is built (V1–V7)

| Slice          | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Where                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| V1             | Background service: `./start-gizmo.sh` launches a supervisor in its own session (`detached`), waits until Vite answers, prints how to stop it. `./start-gizmo.sh --foreground` keeps the old attached behaviour (Ctrl+C stops). Subcommands `status`, `stop`, `restart`, `skip`, `logs [-f] [-n N]`. A second `./start-gizmo.sh` reports "already running" and opens the tab. SIGHUP is ignored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | [start-gizmo.sh](../../start-gizmo.sh), `scripts/dev-service/main.ts`                                |
| V2             | File watching and smart restart: restart-worthy files are content-hashed against the last launch, so a touched or reverted file never restarts. Debounce, then `npm install` first when manifests changed (via `./start-gizmo.sh --prepare`), then restart. Crash backoff (1 s doubling to 30 s), give up after 5 crashes in a minute, fail fast when the port or the Vite project lock is taken.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `scripts/dev-service/rules.ts`, `scripts/dev-service/service.ts`                                     |
| V3             | Web UI notice: restart countdown (default 60 s, `DAZ_SERVICE_COUNTDOWN_SECONDS`) with **Restart now** and **Skip**; a "restart skipped" reminder; a failure banner with **Try again**; restarting banner. With no tab open the restart happens at once (nobody to warn).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `apps/web/src/features/service/ServiceBanner.tsx`, `apps/web/src/features/service/useDevService.ts`  |
| V4             | Card awareness: `data/bundles/*.json` and `data/backups/*.json` present at start are the baseline; later new or changed files are scanned for deck and card **counts only**, announced in the UI ("Card file added: bundles/x.json (12 decks, 2013 cards)") and logged. Half-written or non-bundle files are retried, then reported as unreadable. Nothing is imported automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `scripts/dev-service/dataScan.ts`, `rescanData` in `service.ts`                                      |
| V5             | Logging: `data/.run/service/service.log` (gitignored), ISO timestamps, levels, rotated at 5 MB keeping 3. Default records lifecycle, every restart decision and reason, detected card files, Vite output. `--verbose` adds each file decision; `-debug` adds timings, HTTP requests, state changes. File names, counts, hashes only: never card content or secrets.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `scripts/dev-service/logger.ts`                                                                      |
| V6             | Tests and docs: `devService.test.ts` (rules, scan, logger, restart/skip/now, data detection, request filtering, crash), `serviceBanner.test.tsx`, a real background start/status/stop in `start.test.ts`; `scripts/tsconfig.json` is part of `npm run typecheck`; README and `./start-gizmo.sh -h --full`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `apps/web/tests/devService.test.ts`                                                                  |
| V7             | Restart report and service relaunch: `./start-gizmo.sh restart` waits and prints the state before, each step with its time (stopping, npm install, starting), then the app check, ✓ or ✗ and the log tail (`--no-wait` returns at once; `-debug` adds polling detail). The snapshot carries `lastRestart`, the dev-server pid and the relaunch state; the tab shows a 15 s "restarted"/"service relaunched" notice with **Refresh page**. A changed `./start-gizmo.sh`, `.nvmrc` or `scripts/dev-service/**` offers **Restart service**, **Later** (1 hour) and **Dismiss**, or `./start-gizmo.sh restart --service`: the new code must load (`main.ts selfcheck`) or the old service keeps running; then a detached helper stops it and starts `./start-gizmo.sh` with the same Vite options (output in `data/.run/service/relaunch.log`). `status`, `stop`, `skip` and `logs --errors` use the same `>>>` sections; `stop` force-kills a service that ignores SIGTERM and checks the port is free. A failed start is diagnosed from the log (`main.ts diagnose`): next port when taken, one `npm install` for missing packages, one retry for a crash, otherwise the reason and the problem lines. | `scripts/dev-service/main.ts`, `service.ts`, `apps/web/src/features/service/restartNotice.ts`        |
| B16 support    | `./start-gizmo.sh` reads a versioned, offline completion marker and interactively offers `./bootstrap` when development tooling is new, stale or damaged. The service's own `--prepare` restart path never prompts. The shared setup library keeps Node/dependency fingerprints identical in both entry points.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `bootstrap`, `scripts/lib/setup.sh`, `start.test.ts`                                                 |
| Start recovery | Startup readiness waits for Vite's reported local URL instead of treating its `ready in` banner as sufficient. The page carries a stable application marker for the health check. Failed starts distinguish no address, a restart/crash and a foreign response, then print safe fresh-start, status, logs, port-owner and targeted-PID commands. CLI help documents direct-script fallback when a shell startup-file error prevents `gizmo`/`studyfox`/`sf` aliases from loading.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `scripts/dev-service/main.ts`, `service.ts`, `start-gizmo.sh`, `start.test.ts`, `devService.test.ts` |

## How it works

- **Process model.** `./start-gizmo.sh` (Bash) selects Node, runs `npm install` when needed, then `node scripts/dev-service/main.ts launch`, which spawns
  `run` detached. `run` is the supervisor: it owns a local HTTP endpoint, the file watchers and one child (`npm run dev -w @julia-studyfox/web`, own
  process group so npm, the shell and Vite stop together). State lives in `data/.run/service/service.json` (pid, endpoint, start args).
- **Why a supervisor and not Vite itself.** A restart kills Vite, so the notice and its buttons must live in a process that survives it. The
  browser connects to the supervisor with Server-Sent Events; Vite's own client reloads the page when the new server is up.
- **What restarts and what does not.**

  | Change                                                                               | Result                                                         |
  | ------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
  | `apps/web/src/**`, `packages/*/src/**`                                               | Vite hot reload; nothing to do (logged at `--verbose` only)    |
  | any `package.json`, `package-lock.json`                                              | notice, then stop, `npm install`, start                        |
  | `tsconfig.base.json`, `apps/web` Vite/TS/PostCSS/Tailwind config, `.env*`            | notice, then stop, start                                       |
  | `data/bundles/*.json`, `data/backups/*.json`                                         | "card file added/changed" notice; no restart                   |
  | `./start-gizmo.sh`, `.nvmrc`, `scripts/dev-service/**`                               | notice with **Restart service** / **Later** / **Dismiss** (V7) |
  | everything else (docs, tests, `tools/`, `node_modules`, `dist`, `.git`, `data/raw`…) | ignored                                                        |

  Git checkouts and pulls need no special case: they rewrite files, the watcher sees the burst, waits for it to settle (3 s) and applies the same rules.

- **Countdown.** Change seen → 3 s settle → countdown starts (60 s) → restart. A further change resets it. **Skip** keeps the change listed as pending
  (a reminder with Restart now) and does not re-prompt until the set of changed files differs again. **Restart now** and `./start-gizmo.sh restart` act
  immediately.
- **Safety of the endpoint.** Bound to `127.0.0.1` on a random port; `Host` must be loopback; browsers must come from a `localhost`/`127.0.0.1` origin;
  mutating calls need the custom `X-Daz-Service` header (forces a CORS preflight). The app only talks to it when `./start-gizmo.sh` passed
  `VITE_DAZ_SERVICE_URL`, and only in dev builds: production builds, tests and plain `npm run dev` make no request.
- **Your cards are safe across a restart.** They live in IndexedDB (origin `localhost:5173`, unchanged); a restart reloads the page, it does not
  touch the data. Unsaved text in an open editor would be lost on reload: see V8.

## Open slices

### V7 — Service scripts update themselves (S, P3): built

See the table above. Not done: an automatic countdown for script changes (the relaunch stays user-initiated), and bringing the old service back when the new one fails to start after the hand-over.

### V8 — Do not restart under unsaved work (S, P2)

- **Behaviour:** the app reports "busy" (open card editor with changes, study session with an unanswered question) over the same channel; an automatic
  countdown pauses at 0:05 and waits until idle, while **Restart now** stays immediate. Optionally register a `beforeunload` guard for unsaved
  editors.
- **Accept:** with an unsaved card edit the page is never reloaded by an automatic restart; the banner says why it is waiting.

### V9 — Hand new card files to the import flow (S, P2, after [B13](B13-import-automation.md) I1)

- **Behaviour:** the notice's link opens Settings with the import dialog preselected on the file (the browser cannot read `data/` itself; B13 I1 adds the
  linked-folder handle). Until then the notice only points to Settings → Import bundle. Optional: compare bundle hash with `importRuns` so a file that was
  already imported is not announced again.
- **Accept:** a dropped export becomes one notice; after importing it the notice disappears and a re-scan stays quiet.

### V10 — Login item and health (S, P3)

- **Behaviour:** optional `./start-gizmo.sh install-agent` writing a macOS LaunchAgent (and a systemd user unit on Linux) so the service also survives logout and
  reboot; `./start-gizmo.sh status --json`; a periodic self-check that logs when Vite stops answering on 5173.
- **Accept:** after a reboot the app answers on 5173 without touching a terminal; `./start-gizmo.sh stop` removes nothing it did not create.

## Not in scope

Production hosting or a public server; restarting on source edits that Vite already hot-reloads; importing cards without a confirmation click; watching
`data/raw` or `data/media` (private, large, irrelevant to the app); any network access beyond npm and nvm.

## Verification (done 2026-11-30)

- Unit and integration: `npx vitest run tests/devService.test.ts tests/serviceBanner.test.tsx tests/start.test.ts` in `apps/web`; the latter mocks
  accepted, declined and suppressed bootstrap offers, stale markers, browser repair and Linux system-library repair.
- Live: `./start-gizmo.sh --verbose -- --no-open --port 5180 --bypass-lock` (port 5173 was held by an older foreground Vite), appended a line to `vite.config.ts` and dropped a
  synthetic bundle in `data/bundles`: the countdown reached the event stream, the restart fired on time, the bundle was announced with its counts;
  reverting both restored the baseline. `./start-gizmo.sh stop` cleaned up.
- Not verified: a real browser tab pressing the buttons (CORS preflight and the POST rules were checked with curl; the component is unit tested).

## Progress log

| Slice | Status | Date       | PR / note       |
| ----- | ------ | ---------- | --------------- |
| V1    | built  | 2026-11-30 | merged (PR #8)  |
| V2    | built  | 2026-11-30 | merged (PR #8)  |
| V3    | built  | 2026-11-30 | merged (PR #8)  |
| V4    | built  | 2026-11-30 | merged (PR #8)  |
| V5    | built  | 2026-11-30 | merged (PR #8)  |
| V6    | built  | 2026-11-30 | merged (PR #8)  |
| V7    | built  | 2026-11-30 | merged (PR #20) |
| V8    | open   |            |                 |
| V9    | open   |            | after B13 I1    |
| V10   | open   |            |                 |
