# B10 — Native Windows support

**Status:** To do · **Priority:** P3 · **Size:** M (estimated 2–4 engineering days) · **Depends on:** none · **Related:** [B11](../done/B11-test-tiers-and-full-smoke-gate.md)

Independent of feature-parity work; prioritise it when native Windows support becomes a goal. [B11](../done/B11-test-tiers-and-full-smoke-gate.md)
T2 makes `verify` Bash-free; do the Windows work without duplicating that runner.

- **Goal:** support developing and running the whole repo on native Windows 10/11 (PowerShell or Command Prompt), while preserving the
  existing macOS/Linux workflows. This is not a desktop-app or installer project; the app remains browser-only.
- **Why:** the web app and Node/Playwright exporter appear mostly platform-neutral, but `./start-gizmo.sh` is Bash-based. The current start
  instructions cover macOS/Linux only; B11 T2 already supplies the cross-platform TypeScript `verify` runner.
- **Where:** add a native Windows startup path (for example `start.ps1`, or a shared Node bootstrap); keep the shared `verify` runner;
  document installing/selecting the required Node version and installing
  Playwright Chromium. Keep paths and temporary-file handling compatible with Windows, including repo paths containing spaces.
- **Accept:**
  - From a clean checkout on Windows 10/11, install dependencies and run the app using documented native commands, without WSL or
    requiring Git Bash.
  - `npm run verify` and `npm run test:e2e` pass on Windows; the headed exporter login can launch Chromium and persist its profile.
  - Confirm app backup/restore and exporter data paths work; preserve existing macOS/Linux startup and verification workflows.
  - Run the checks on a native Windows machine or Windows CI runner if org policy allows. If CI is unavailable, document the manual
    Windows validation performed.
- **Estimate:** about 2–4 engineering days for setup changes, documentation and validation; app-only browser smoke testing should take
  hours and is not expected to require a port.
