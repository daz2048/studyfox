# B17 — GitHub Actions CI

**Status:** Done (A1 in PR #36; A2 is not planned, so nothing remains) · **Priority:** P1 · **Size:** S · **Depends on:** none · **Related:** [B11](../partially-done/B11-test-tiers-and-full-smoke-gate.md)

**Delivered:** 2026-12-01, PR #36 (0.37.0).

- **Goal:** run the inexpensive `npm run verify` and Chromium/mobile e2e gate on GitHub Actions without creating a second CI-only path.
  The full smoke profile stays local to conserve free Actions minutes.
- **Why:** CI is the backstop for a private, single-user app whose core promise is not losing data. It must enforce the same contracts and
  privacy guards that local development uses, while keeping the live Gizmo workflows manual.
- **Where:** `.github/workflows/ci.yml` and optional `.github/dependabot.yml`. The commands, stage
  inventory, workflow hardening rules and pinned action SHAs live in the
  [GitHub Actions section of 08-test-plan.md](../../docs/08-test-plan.md#github-actions-plan).
- **Slices:**
  - **A1 / test-plan T1: minimal PR CI (S). Done in PR #36.** Add `ci.yml` with a `verify` job (`npm ci`, `npm run verify`) and a Chromium `e2e` job
    (`npm ci`, install Chromium, build, `npm run test:e2e -- --project=chromium` with `CI=true`). Upload the Playwright report only on failure.
    Use the pinned SHAs, `contents: read`, `pull_request` (never `pull_request_target`), `persist-credentials: false`, concurrency and
    per-job timeouts from the plan. After the first green run, make `verify` and `e2e` required checks if the GitHub plan allows it.
  - **A2 / test-plan T9: not planned.** Do not schedule full smoke, Firefox/WebKit, coverage or dependency audit jobs. Run
    `npm run smoke` locally on the final tree before a PR; `npm run smoke:check` ties the result to that exact worktree.
- **Accept — A1:** a real PR has green `verify` and `e2e` checks; one deliberately broken commit fails the intended check; a failed Playwright
  run uploads a synthetic-only HTML report/traces; no artifact contains `data/`; both jobs use Node from `.nvmrc` and need no secrets.
- **Minutes budget:** every workflow must stay within GitHub's free minutes and never crowd out the Pages deploy on merge. CI runs on PRs only
  (not drafts, not on `push` to `main`), cancels superseded runs and runs `e2e` only after `verify` passes. Full smoke remains local and is
  never scheduled. Rules and `npm run actions:usage`: [GitHub Actions minutes](../../docs/09-github-pages.md#github-actions-minutes).
- **Workflow files:** `.github/workflows/**` was once denied to Copilot by org content policy; since the move to `daz2048/studyfox` it can be
  edited. If an edit is denied again, add the file by hand rather than working around the policy.
- **Never automate:** `export:login`, `export:recon`, `export:run` or `export:media`. They need the user's headed Gizmo session and remain
  manual by design.
- **Open:** whether the private GitHub plan allows required checks. Firefox/WebKit remain local smoke targets.
- **Maintenance:** keep PR workflow actions pinned and inspect usage before adding another hosted check. Do not turn full smoke into a scheduled
  workflow.

## Progress log

- **2026-12-01, A1 (PR #36):** `ci.yml` with `verify` and `e2e` (Chromium and mobile projects against `vite preview`, report on failure only,
  kept 7 days). Required checks are not set yet: decide after the first green runs.
