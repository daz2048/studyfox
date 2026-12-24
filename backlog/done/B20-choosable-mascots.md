# B20 — Choosable home-page mascots: built-in folder and your own uploads

**Status:** Done (PR #16) · **Priority:** P3 · **Size:** M · **Depends on:** none · **Related:**
[B15](../partially-done/B15-themes-and-weather-scenery.md) (motion setting; mascots already honour `prefers-reduced-motion`)

**Delivered:** 2026-11-30, in the working tree; to be committed with the user's approval.

## Goal

Like Gizmo's home page, show a friendly character next to "What shall we Study?", and let the user choose it in Settings: Studyfox (the
default), any built-in mascot, or an image of their own. Built-in art must be original or licensed; Gizmo's axolotl is not copied.

## Decisions

1. **Built-ins come from the repo-root [`mascots/`](../../mascots) folder, found at build time.** The app is a static site, so nothing can
   list a folder at runtime; `import.meta.glob` in `features/mascots/builtin.ts` picks up every `svg/png/webp/gif/jpg/jpeg` file. Adding a
   file plus its entry in `mascots/mascots.json` (name, animated, credit, licence) needs no code change. Files are emitted as hashed
   assets, never inlined (`build.assetsInlineLimit`), because the CSP only allows `'self'` and `blob:` images.
2. **Formats:** PNG/APNG, GIF, WebP (still or animated), JPEG and SVG, all rendered through `<img>`. Video and Lottie are out (CSP
   `media-src 'none'` and a large player library).
3. **Motion:** still mascots float gently (CSS); animated ones move on their own. `prefers-reduced-motion` stops the float, and an
   animated image is drawn as its first frame on a canvas. SVG mascots carry their own reduced-motion rule.
4. **Choice:** Settings → Appearance → Mascot, a radiogroup of tiles; applied at once. Stored in the `settings` table
   (`appearance.mascot` = `builtin:<slug>` or `upload:<sha256>`); an unknown value falls back to Studyfox.
5. **Uploads** (`features/mascots/upload.ts`), checked by bytes, never by name:
   - at most 5 MB uploaded, 1 MB stored, 1024×1024, at least 64×64, 12 uploads;
   - a too-big **still** image is shrunk to 512 px (WebP, PNG if WebP encoding is missing);
   - a too-big **animated** image is refused with a message, so it never silently loses its animation;
   - an SVG is sanitised with DOMPurify (no scripts, `foreignObject`, `<image>`, event handlers or external URLs);
   - bytes live in `media` (sha-256 id, deduplicated), metadata in a new `mascots` table (Dexie version 3).
6. **Backups:** `ExportBundle` v5 adds `mascots[]` and `settings.appearance.mascot`; uploaded mascots' bytes are always embedded. A restore
   brings back the mascots and the choice; a merge only adds missing mascots. Deleting a mascot keeps the image if a card uses it.

## Tests

- Unit (`apps/web/tests/mascots.test.tsx`): format and animation sniffing, the `mascots/` folder contract (every file listed, licensed,
  the right format, under 1 MB, SVGs survive sanitising), SVG sanitising, upload rules, store (dedupe, cap, delete), backup round trip, picker.
- Contracts: bundle v5 snapshot with a v4 fixture; Dexie v3 with a `mascots` sample row.
- e2e (`apps/web/e2e/mascots.spec.ts`): pick a built-in and reload; oversize animated upload refused; upload, backup, wipe, restore.

## Not in scope

- A mascot that reacts to study results, or several mascots per page.
- A pause control separate from the device's reduced-motion setting (belongs to B15 T2's `motion` setting).
