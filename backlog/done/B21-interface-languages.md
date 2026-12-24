# B21 — Interface languages: English, French, Polish, Spanish, German, Ukrainian

**Status:** Done (PR #18) · **Priority:** P2 · **Size:** L · **Depends on:** none · **Related:** [B22](../to-do/B22-translation-review-and-completion.md) (review and gaps),
[B15](../partially-done/B15-themes-and-weather-scenery.md) (the theme pattern this copies)

**Delivered:** 2026-11-30, in the working tree; to be committed with the user's approval.

## Goal

Let the interface be read in English (default), French, Polish, Spanish, German or Ukrainian, with an easy, certain way back if a language is chosen by mistake.
Only the app's own text changes; cards, deck and folder names stay as written.

## Decisions

1. **i18next + react-i18next** with typed keys ([ADR 0007](../../docs/adr/0007-i18next.md)). English is bundled and is the fallback; other languages load on demand from the app's origin.
2. **First visit is always English**; the browser language is not detected.
3. **Device-only storage** (`localStorage` `julia-studyfox.language`): no Dexie change, no `ExportBundle` change, no migration.
4. **Four safety nets:** an always-English globe button in the top bar, a 20 s "Keep this language?" trial that reverts (also on Escape, Go back and tab close), a Settings row whose
   heading and help stay English, and the `?lang=en` address.
5. **Plurals and formats** come from `Intl`: `pluralise()` was removed in favour of plural keys; `formatInterval`, `formatDateTime` and `formatBytes` follow the active language.
6. **Names are never inflected**; sentences use "Label: {{name}}" shapes where a case ending would be needed (Polish, Ukrainian).
7. **Translations are AI drafts**, flagged in Settings until reviewed. Gaps are tracked in `untranslated.json` and checked exactly by `contract.i18n`.

## Delivered

- Foundation and switching UI: `apps/web/src/i18n/`, `apps/web/src/features/language/`.
- Every user-visible string extracted into 14 namespaces and translated into the five languages (`apps/web/src/i18n/locales/`).
- Tests: `tests/language.test.tsx` (storage, `?lang=`, trial, keep, revert, Escape, countdown, plurals, English-only controls), `tests/contracts/i18n.test.ts`
  (`contract.i18n`), `e2e/i18n.spec.ts`; test area `i18n` for `npm run t -- --area i18n`.
- Docs: [docs/10-i18n.md](../../docs/10-i18n.md), ADR 0007, AGENTS.md rules.

## Not done (see B22)

Native review, a lint rule against new hard-coded strings, a layout pass in every language, and translating the error and warning text produced by `@julia-studyfox/core`
(import validation) and by the dev-service scripts, which still reaches the UI in English.
