# B11 — Test tiers and full smoke gate

**Status:** Done (T0–T8 and T10 implemented; T9 is not planned) · **Priority:** P1 · **Size:** L · **Depends on:** none · **Related:** [B17](B17-github-actions-ci.md), [B10](../to-do/B10-native-windows-support.md), [B12](../partially-done/B12-automatic-backups-and-restore-safety.md)

**Delivered:** 2026-11-30 to 2026-12-25, PRs #6–#42 and #48 (T7 browser-scale budget, 0.47.0).

- **Goal:** a quick test loop while developing and a full smoke gate run once before a PR (the `daz-dariamin` `smoke` pattern: named
  stages, profiles and a result marker tied to the exact worktree). GitHub Actions consume the same inventory in
  [B17](../done/B17-github-actions-ci.md). Full design, stage inventory and area map: [08-test-plan.md](../../docs/08-test-plan.md). Read it
  before starting; this entry is the pick-up summary.
- **Why:** as of 2026-11-29 there are 299 unit tests, one Chromium e2e on the dev server, no CI, no pre-PR gate, and nothing that automatically
  enforces the AGENTS.md rules (bundle version bump, no network, privacy paths, sanitised content). `npm run verify` is about 25 s, but the web
  unit suite is slow only because `start.test.ts` takes 10 s of its 11 s.
- **Profiles (budgets):** `fast` (`npm run t`, changed files only, 10 s), `area` (30 s), `verify` (about 25 s, unchanged name and meaning,
  run by B17 on every PR), `smoke` (`npm run smoke`, about 5 min: production build in Chromium, Firefox and WebKit, a11y, guards, coverage and
  `./start-gizmo.sh`; **local only, before a PR, on the final tree**). Full smoke is deliberately not scheduled in GitHub Actions so it does
  not consume free Actions minutes.
- **Where:** a Node/TS runner and inventory under `scripts/test/` (the retired `scripts/verify-all.sh`), contract tests in
  [packages/core/tests](../../packages/core/tests) and [apps/web/tests](../../apps/web/tests), the Playwright specs and harness in
  [apps/web/e2e](../../apps/web/e2e) and [playwright.config.ts](../../apps/web/playwright.config.ts). Workflow YAML belongs to B17.
- **Slices (details, exit evidence and order in the plan):**
  - **T0–T5** are complete · **T6** now includes `persistence`, `rescue-to-app` and serious/critical `a11y` checks · **T7** cross-browser data/import/weather checks are green, and
    `scale.spec.ts` holds 2,200 cards to a 1.5 s budget per step in Chromium (PR #48) · **T8** now provides `npm run smoke`, `script.start` and `npm run smoke:check` with exact-worktree evidence (no `./smoke` wrapper yet) · **T10** enforces measured web coverage floors.
  - T1 is owned by [B17](B17-github-actions-ci.md). T9 scheduled smoke is intentionally not planned.
- **Accept:** the plan's acceptance checklist; in short, `npm run t` under 10 s, a clean-tree `npm run smoke` passes and `smoke:check` ties it
  to that tree, each new guard is shown to fail once when the rule is broken, and `npm run verify` stays green throughout.
- **Blocked by:** nothing. Workflow files are tracked separately in B17 because they are denied to Copilot by org content policy.
- **Never in any profile or CI:** the live Gizmo steps (`export:login`, `export:recon`, `export:run`, `export:media`).
- **Left open (not blocking):** a11y strictness (serious and critical issues only today) and parallel Playwright workers (still one).
  Firefox/WebKit stay local and do not block hosted PR runs.
- **Hooks for later items:** [B12](../partially-done/B12-automatic-backups-and-restore-safety.md) adds backup-folder e2e specs on the T5 harness and relies on the
  `guard.data-valid` stage (T4) for tracked backups; a small guard that keeps the [backlog index](../README.md) in step with the folders can
  join T4.
