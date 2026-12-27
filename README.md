# Julia Studyfox

A free, **private, single-user** flashcard app that runs in your browser: highlight-driven quizzing and spaced repetition,
with your cards kept on your own device. It is built to be hosted as a static site on GitHub Pages
and is published at **https://daz2048.github.io/studyfox/** (see [docs/09-github-pages.md](docs/09-github-pages.md)).
If you are searching for **Studyfox on GitHub**, **Julia Studyfox flashcards**, or a private browser-only app
with spaced repetition, this is the project. Studyfox is independent and currently does not generate cards with AI.

It started as a way to rescue a few thousand custom cards from [gizmo.ai](https://gizmo.ai), which has no data export, and
the repository still contains that rescue tool. Julia Studyfox is an independent project and is **not affiliated with, or
endorsed by, Gizmo**; "Gizmo" is the name of that third-party product. Its look is inspired by the Gizmo home screen, but all
artwork (the fox, the icons) is original.

- Browser-only by default: React + IndexedDB, **no server, no accounts, no sync**. An opt-in Social feature (friends, leagues, groups, shared decks, on a self-hosted VM) is planned: [ADR 0010](docs/adr/0010-optional-social-self-hosted.md), [B25](backlog/social/B25-social.md).
- Light by default, with dark and "match my device" themes (Settings, or the button in the top bar), four colour palettes for each, and an
  animated **scenery** background by default (sun, stars, drizzle, rain and heavy rain, snow, fog, storm, with wind that slants the rain) that can
  be held still or replaced by a plain or soft-gradient one. Each kind of weather has its own visitors: a snail in drizzle, a frog and a duck in the
  rain, ducklings in heavy rain, an owl peeping from a tree in a storm, a kite on windy days, a rabbit in the snow, an owl in the fog, a hedgehog on
  clear nights and sheep on cloudy days. When it rains, the mascot holds an umbrella (more can be bought with gems).
- **Your name**: set it in Settings and the app greets you by it on Home (with a little wave), and shows it in the sidebar, the avatar, your
  profile and the tab title instead of "Julia". Long names are kept up to 40 characters; tight places show the first 12.
- **Live weather**, on by default: the scenery follows the weather at a rough place (found once from your IP address, or a city you type) and Home
  shows a small weather icon with the place, temperature and chance of rain. Turn it off in Settings → Appearance. This is the only feature that
  uses the internet; see [ADR 0008](docs/adr/0008-optional-weather-requests.md).
- A **sound button** in the top bar loops a random track from the [sound catalogue](sounds/README.md): white, pink or brown noise,
  or background music. Stop and start it again to hear a different track. The only sound that starts by itself is a quiet, 20-second
  rain sound, once a visit, when it is raining (the browser may wait for your first click); the same button stops it.
- Screens that are not built yet (Social, Public decks, Study groups and so on) lead to an "in progress" page that links to
  GitHub issues, so you can say what you would like to see.
- Your cards live in your browser profile, so **backups are a first-class feature** (see [Backups](#backups)).
- Everything is plain TypeScript in an npm-workspaces monorepo.

## Repo layout

```
apps/web/              the app (Vite + React + Dexie)
packages/core/         framework-free domain logic shared by app and tools (schemas, content, questions, FSRS)
tools/gizmo-export/    Node + Playwright CLI that backs up YOUR cards from gizmo.ai into an ExportBundle JSON
docs/                  plan, architecture, data model, ADRs, recon notes
diagrams/              Mermaid diagrams: architecture, imports, app and study flows, data model, export workflow
data/                  your private content (bundles + backups tracked as text; raw/media/profile ignored)
scripts/test/          verify and quick-loop runner, contract and privacy guards
scripts/ci/            GitHub Actions helpers (npm run actions:usage)
.github/workflows/     CI on pull requests, verify-build-deploy to GitHub Pages on merge
```

Start with [docs/README.md](docs/README.md).

## Quick start

```bash
./start-gizmo.sh            # installs dependencies, runs the app in the background, opens http://localhost:5173
./start-gizmo.sh status     # also: stop, restart, skip, logs -f; ./start-gizmo.sh --foreground runs attached
```

`./start-gizmo.sh` (macOS and Linux) prints the branch, commit and worktree state, selects Node 26 through nvm
(installing it if missing), and runs `npm install` only when dependencies changed since the last run.
It opens the app in the default browser; use `./start-gizmo.sh -- --no-open` or `BROWSER=none ./start-gizmo.sh` to skip
opening it. Before opening the browser it checks that the address really serves this app. A running service
that does not (an old version, or a crashed dev server) is stopped and started fresh. If something else holds
port 5173, it names the owner and uses the next free port, with a warning. A different origin uses a different,
empty IndexedDB database, so free 5173 and re-run to get back to your data. Every start also reports the shell
aliases (`gizmo`, `studyfox` and `sf`): all good, added, fixed or left alone (`--no-alias` skips them). See `./start-gizmo.sh -h`.

The app runs as a background service, so closing the terminal does not stop it. The service watches the repository: source edits
hot-reload, while a changed `package.json`, lockfile or Vite/TypeScript config restarts the dev server (running `npm install` first when
needed) after a 60 second notice in the web UI with **Restart now** and **Skip**. New or changed files in `data/bundles` and
`data/backups` are announced in the app with their deck and card counts; nothing is imported without your confirmation.
`./start-gizmo.sh restart` (or `gizmo restart`) shows what is running and pending, each restart step with its time, then checks the app answers
and ends with ✓ or ✗ and the log tail; the open tab shows a short "restarted" notice with **Refresh page**. When the service scripts
themselves change, the app offers **Restart service**, **Later** and **Dismiss**, or run `./start-gizmo.sh restart --service`.
`status` checks the address really serves the app and lists what needs attention; `stop` reports each step and checks the port is free;
`logs --errors` shows only problem lines. `gizmo debug` (or `-debug`) ends any command with a debug report on stderr: paths, Node, service state, port owner and the log tail. When the app does not start, the log is diagnosed: a taken port moves to the next one,
missing packages get one `npm install`, a crash one retry; anything else stops with the reason and the log lines that matter. Logs are in
`data/.run/service/service.log` (`./start-gizmo.sh logs -f`); add `--verbose` or `-debug` for more. A failed start prints a `Fresh start`
section with `./start-gizmo.sh stop && ./start-gizmo.sh`, status, error-log, full-log and port-owner commands. If another process still owns
the port, inspect its PID before using `kill <PID>`; `./start-gizmo.sh stop` is always the first choice. If `studyfox` or `sf` is not found,
use the direct script from this repository, then run `source ~/.zshrc` and fix any earlier error in that file before relying on the aliases.
Details: [B16](backlog/to-do/B16-always-on-start-service.md).

For development, `./bootstrap` does the same Node and dependency setup and installs Chromium, Firefox and WebKit for Playwright.
`./start-gizmo.sh` never downloads browsers: when the versioned bootstrap marker is missing or stale, it offers to run `./bootstrap` interactively.
`./bootstrap` also adds `gizmo`, `studyfox` and `sf` aliases (each in a marked block in `~/.zshrc`, or the bash startup file) that run
`./start-gizmo.sh` from any directory, for example `sf status` or `studyfox logs -f`; open a new terminal afterwards. It never replaces an
alias you wrote yourself, and `--no-alias` skips them. At the optional bootstrap prompt, Enter means yes; `n` skips it.
`./bootstrap --check` changes nothing and lists the NEW/UPDATE/REPAIR decision, installed sizes and command readiness. On Linux it also
launches all three browsers to verify host libraries; rerun `./bootstrap --with-deps` if they are missing. The disposable
`./scripts/bootstrap/docker-smoke` validates the clean Debian case without making Docker an app runtime dependency.

The equivalent manual sequence and quality gates are:

```bash
nvm use
npm install
npm run dev
npm run t          # quick loop: changed files only (npm run t -- --area study for one area)
npm run verify     # every gate: format, lint, typecheck, tests, contracts, guards, build
npm run smoke      # local-only: coverage + production preview in all browsers + start; not scheduled in Actions
npm run smoke:check # confirm the last full smoke run still matches this exact worktree
npm run test:e2e   # Playwright (run `./bootstrap` once; it installs all three browsers)
# E2E_TARGET=preview npm run test:e2e   # the same specs against the production build
npm run actions:usage   # GitHub Actions minutes this month (see docs/09-github-pages.md)
```

## Rescuing your Gizmo cards

Read [docs/05-gizmo-rescue.md](docs/05-gizmo-rescue.md) first. In short:

```bash
npm run export:login      # log in to Gizmo yourself in the opened browser
npm run export:recon      # browse My Decks; records response SHAPES (no content) to learn the API
npm run export:run        # capture raw responses (assisted: you open each deck)
npm run export:media      # download images
npm run export:snapshot                                   # dated exact source archive
npm run export:normalize  # raw -> data/bundles/gizmo-export-<date>.json
npm run export:verify     # counts, schema, integrity
```

Also send Gizmo the data-access request in [docs/gizmo-data-request.md](docs/gizmo-data-request.md).
Lossless source snapshots live in `imports_gizmo_ai/`, while the generated `ExportBundle` remains the
single format imported by the app. The app's **Public decks** page ships curated snapshots of the four
rescued deck trees and uses the normal previewed, idempotent merge/overwrite flow.

## Backups

IndexedDB can be wiped by "clear site data", a profile reset or a different origin. The app therefore has
**Settings → Export backup / Restore** (schema-versioned JSON, same format as the Gizmo bundle) and warns when
the last backup is older than 7 days. Keep backups in `data/backups/` (committed to this private repo, text only).
Images are not in git: they live in IndexedDB and in `data/media/` (gitignored), so include that folder in your
normal machine backup.

Backups start when you click, and with a linked folder they also run by themselves while the app is open: shortly after it opens, every 15 minutes, after a study
session and when you leave the tab, at most once per interval you choose (daily by default) when something changed. Nothing runs while the app is closed. In Chrome and Edge the save dialog's file is read back and checked before it counts, and you
can link a backup folder (Settings → Backup folder; the project's `data/` folder fits) so each backup is written there and checked without a dialog; the
browser may ask permission again after a restart. A backup to that folder also saves each image once, as `media/<sha256>.<ext>` beside `backups/`, and a
restore brings the images back from it; images the library cannot save or the folder cannot give back are listed. A plain download (Firefox, Safari) cannot be checked. Before a replace-restore or "Delete all data", the
app saves a verified safety copy inside the browser (the last 3 are kept, and Settings can undo from them); "Clear site data" deletes them too. A restore assistant is planned as
[B12](backlog/partially-done/B12-automatic-backups-and-restore-safety.md); do that before relying on the app for real data.

## Status

See [docs/06-roadmap.md](docs/06-roadmap.md). What changed in each version is in [CHANGELOG.md](CHANGELOG.md); the app shows its
version at the bottom of Home and in Settings → About, linking to the same release notes.
