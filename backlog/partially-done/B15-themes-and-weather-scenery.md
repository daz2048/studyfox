# B15 — Themes: weather scenery, forced scene, animation control and automatic light/dark

**Status:** Partially done (T1 with the Studyfox look; T2, T3 and the chip built with palettes; T4 and T5 open) · **Priority:** P3 · **Size:** L (five slices, T1–T5) · **Depends on:** none to start; T3 needs a small ADR (the first network calls the app ever makes) · **Related:** [B9](../to-do/B09-optional-ai-byok.md) (also needs `connect-src`), [B11](../done/B11-test-tiers-and-full-smoke-gate.md) (browser specs)

**Pick-up contract.** Read this file, [AGENTS.md](../../AGENTS.md) and [02-architecture.md](../../docs/02-architecture.md) (Security). Check the branch and worktree and keep
unrelated changes. Take the lowest open slice in the [progress log](#progress-log) whose dependencies are done; one slice per PR. Never commit or push without
explicit approval. Run `npm run verify` before calling a slice done. This item needs **no** `ExportBundle` bump and **no** Dexie `version(n)`: appearance is a
device preference stored in `localStorage`, not in the backup (see [Decision 1](#decisions-recommended-unless-you-object)). If you find you need one, stop and say so.

## Built on 2026-11-30 (amends the plan below)

Palettes, scenery, live weather and the Home chip were built together, with these changes to the plan (the slices below remain the record of intent):

- **Palettes (new):** four light (Studyfox, Cream, Mint, Sky) and four dark (Slate, Midnight, Forest, Plum), chosen independently, plus a background of Plain,
  Soft gradient or Scenery. A palette re-tints Tailwind's `slate` and `indigo` variables in `styles/palettes.css`, so no component changed.
- **Decision 2 amended:** an approximate location is allowed, but only when the person picks "Use my approximate location" after reading what is sent (it asks
  `ipwho.is` once and reveals the IP address); a typed city avoids it, and a failed lookup asks for a city instead of guessing. See
  [ADR 0008](../../docs/adr/0008-optional-weather-requests.md).
- **Settings differ from the model below:** one on/off for animations (default from reduced motion) instead of Full/Static/Off, `calmWhileStudying` as planned,
  `liveWeather` on/off with the place and last answer in `julia-studyfox.weather`; the light/dark mode keeps its own key `julia-studyfox.theme`, and the rest is in
  `julia-studyfox.appearance`. Fixed scene and time are the fallback whenever live weather is off or unavailable.
- **Chip answered:** the Home header shows a weather chip (icon, place, temperature, rain chance) once live weather is on; it links to the weather settings.
- **Surfaces:** the sidebar and page use a translucent blurred surface only while the background is Scenery; rain, snow and visitors draw in front of the
  page so they stay visible, the sky behind it.
- **More weather (2026-12-02, PR #38):** live weather tells drizzle (WMO 51–57), rain and heavy rain (65, 67, 82) apart, and asks Open-Meteo for
  `wind_speed_10m` (windy from 25 km/h, `<html data-wind>`). Drizzle and Heavy rain are also hand-picked scenes, with a Windy switch. New visitors
  (`scenery/Visitors.tsx`): snail, duck, ducklings, storm owl in a tree hollow, kite, rabbit, fog owl, hedgehog and sheep. When it rains the
  mascot holds an umbrella and a quiet 20-second rain sound plays once a visit (`sounds/RainSound.tsx`).
- **Not built yet:** T4 (dark between sunset and sunrise) and T5's contrast audit, performance profile and the remaining docs.

## Remaining work and release hand-off

- **Translations (open; [B22](../to-do/B22-translation-review-and-completion.md)):** the new palette, background, scenery and weather strings are English
  only. French, Polish, Spanish, German and Ukrainian currently fall back to English; the missing keys are recorded in
  [untranslated.json](../../apps/web/src/i18n/untranslated.json). Translate the new `settings` and `home.weather` keys, refresh that inventory and check the
  layouts in all five languages.
- **Follow the sun (open; T4):** automatic dark between sunset and sunrise, with the documented device-preference and polar-day/night fallbacks.
- **Contrast (open; T5):** measure AA contrast across every palette and scene, day and night, including Study, Settings and dialogs; fix any failures.
- **Performance (open; T5):** profile full motion, animations off and hidden tabs; record CPU and rendering evidence. Passing functional tests is not a
  performance or contrast audit.
- **Release bookkeeping (resolved for this PR):** add the appearance release after the already-merged streak release (0.25.0, PR #25), with its own minor
  version and matching [CHANGELOG](../../CHANGELOG.md) entry. Never reuse the streak release's version.
- **Shared-tree separation (resolved for this PR):** prepare the appearance branch in a separate worktree from current `main`; include only appearance
  changes and directly related documentation. Keep unrelated import work in the original checkout untouched; the streak changes are already in `main`.
  Stage explicit paths and recheck the branch, worktree and upstream immediately before committing or pushing.

## Goal

Make the app pleasant to live in without touching the study content:

1. **Weather scenery.** An optional animated sky behind the app that follows the weather at your location: sun and birds by day, stars, moon and UFO on clear
   nights, fog, **rain with a hopping frog**, snow, a dark storm sky. Borrowed from the homepage of your games site.
2. **Force a scene.** Pick any scene and time of day by hand (handy offline, for demos, or just because you like the frog).
3. **Animation control.** Full, calm (static scene) or off, defaulting to the OS "reduce motion" setting; optionally paused during study.
4. **Automatic light/dark.** Follow the OS, or follow the sun (dark between sunset and sunrise at your location), or force light or dark.

Non-goals: weather data in cards or study logic; sound; notifications; any server; syncing the choice between devices; lightning flashes (the games site has none either,
and flashing is an accessibility risk).

## Where we are (verified in code, 2026-11-30)

- **Dark mode is already half there, but only "follow the OS".** [index.css](../../apps/web/src/styles/index.css) sets `color-scheme: light dark`; the markup uses
  Tailwind `dark:` utilities (82 uses in 19 files under `apps/web/src`). Tailwind 4's default `dark:` variant is the `prefers-color-scheme` media query, so a
  **forced** theme cannot work until the variant is redefined (T1). There is also a hand-written `@media (prefers-color-scheme: dark)` block for `.md` links and
  highlights at the end of `index.css` that must move to the same switch, or Markdown would ignore a forced theme.
- **No network, by design, and tested.** [02-architecture.md](../../docs/02-architecture.md) says "the app makes no network requests"; the CSP in
  [index.html](../../apps/web/index.html) is `img-src 'self' blob:; media-src 'self'; object-src 'none'` (media was `'none'` until the background sounds) (no `connect-src`, so `fetch` to other origins is allowed
  today only because `default-src` is unset; T3 must make that explicit). [local-images.spec.ts](../../apps/web/e2e/local-images.spec.ts) asserts remote images are never
  requested. Weather is therefore the **first feature that talks to the internet**; it must be opt-in and visibly bounded.
- **Settings in IndexedDB are part of the backup.** `settings` rows (`study.*`, `lastBackupAt`; see
  [settings.ts](../../apps/web/src/db/repositories/settings.ts)) travel in `ExportBundle` v4, and backups are committed to the private repo. A location must not end up there.
- **Surfaces are opaque.** [AppShell.tsx](../../apps/web/src/components/AppShell.tsx) and pages use `bg-white dark:bg-slate-900` panels on a `bg-slate-50 dark:bg-slate-950`
  body. A background scene would be invisible, or fight the text, until surfaces become translucent (T2).
- **Nothing for weather or location exists.** No geolocation, no scene, no theme toggle, no appearance section in
  [SettingsPage.tsx](../../apps/web/src/features/settings/SettingsPage.tsx).

## What we built in the games site (assessed 2026-11-30)

Source repo: `~/git/gry-darka` (your games homepage; **not** a dependency of this repo, so copy and adapt, do not link). Plain JavaScript, no build, no dependencies.
Total about 660 lines of runtime code and 420 lines of tests; that work is the head start.

| Games file                                                              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                 | Reuse in julia-studyfox                                                                                                                                                                                            |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `weather.css` (281 lines)                                               | The whole sky: `.weather-sky` layers (daylight, twilight, sun, stars, shooting stars, UFO, moon, clouds, rain/snow particles) driven by `body[data-weather]`, `data-sky-stage` and CSS variables `--weather-light`, `--weather-twilight`, `--weather-darkness`, `--weather-sun`, `--weather-sun-x/y`; eight visitors (birds, butterfly, **frog**, snow crystal, fireflies, leaf); keyframes; `prefers-reduced-motion`; paused in hidden tabs | **Copy almost verbatim** into `styles/scenery.css`. Pure CSS, framework-free. Re-key the selectors from `body[...]` to `html[data-scene=...]`. Drop the `.weather-panel/shortcut` rules                            |
| `index.html` lines 698–739                                              | The sky markup: layered `div`s plus inline SVG visitors (birds, frog, butterfly, crystal, leaf)                                                                                                                                                                                                                                                                                                                                              | Port to a `<Scenery />` React component (static JSX, `aria-hidden`, `pointer-events: none`)                                                                                                                        |
| `weather.js` `weatherTheme` (l. 85)                                     | Maps Open-Meteo WMO codes to `clear / partly-cloudy / cloudy / fog / rain / snow / storm`; **throws on an unknown code** so bad data shows the neutral sky, not a wrong one                                                                                                                                                                                                                                                                  | Port as `weatherCode.ts`, keep the throw                                                                                                                                                                           |
| `weather.js` `updateSky` (l. 113)                                       | The clever part: from sunrise/sunset periods (yesterday, today, tomorrow) and `is_day`, derive `light`, `twilight`, `stage` (dawn/day/sunset/dusk/night) with a 45-minute ramp either side of each event, plus the sun's arc position. Handles polar day/night (no sunrise) by falling back to `is_day`                                                                                                                                      | Port as a **pure function** `computeSky(now, periods, isDay)` returning numbers; the React layer sets the CSS variables. Easy to unit test                                                                         |
| `weather.js` `updateWeather` (l. 176), `rainChance` (l. 164)            | One Open-Meteo call: `current=weather_code,is_day,temperature_2m`, `daily=sunrise,sunset`, `hourly=precipitation_probability`, `timeformat=unixtime`, `timezone=auto`, `past_days=1`, `forecast_days=2`; rejects data older than 2 h; clears the sky on any failure; throttled refresh every 30 min                                                                                                                                          | Port as `openMeteo.ts` with a **zod** response schema (house style) instead of hand checks. Keep the 2-hour staleness rule and the failure behaviour                                                               |
| `weather.js` `validateLocation`, `fetchJson` (l. 33, 74)                | Validates and **rounds coordinates to 2 decimals** (about 1 km); `fetch` with 6.5 s abort, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`                                                                                                                                                                                                                                                                                            | Port both. Same privacy posture                                                                                                                                                                                    |
| `weather.js` city search (l. 265), device location (l. 307)             | Open-Meteo geocoding search (5 results) and a single opt-in `getCurrentPosition` (no high accuracy, 8 s timeout, 5 min cache), with late-response guards (`locationRevision`, `AbortController`)                                                                                                                                                                                                                                             | Port as `location.ts` plus a small settings UI. Keep the late-response guard: it fixed a real race                                                                                                                 |
| `weather.js` `estimateLocation` (l. 238), cookie code (l. 48–72)        | IP lookup via ipwho.is with London fallback; 180-day first-party cookie                                                                                                                                                                                                                                                                                                                                                                      | **Do not port.** IP lookup sends your IP to a third party on first load, which this app's privacy stance rejects. Use `localStorage`, not a cookie ([Decisions 2 and 3](#decisions-recommended-unless-you-object)) |
| `weather.js` `refreshIfNeeded` (l. 353) and `weather-paused` body class | Pauses all animation in a hidden tab, refreshes on return if stale, recomputes the sky every minute                                                                                                                                                                                                                                                                                                                                          | Port as `useSky()` effect plus `html[data-paused]`                                                                                                                                                                 |
| `scripts/test_weather.js` (19 tests)                                    | Cases worth keeping: all weather codes map, five sky stages from solar times without another request, missing solar times fall back to `is_day`, invalid/stale/failed weather stays neutral, late responses cannot overwrite a chosen city, fractional-offset timezones, refresh throttling and hidden tabs                                                                                                                                  | Re-express as Vitest cases against the pure functions and the hook, with `fetch` mocked. The games tests fake the DOM by hand; we do not need that                                                                 |
| `README.md` "Weather background"                                        | Behaviour and privacy write-up, rate limits (Open-Meteo free tier 10,000 calls/day, non-commercial; **CC BY 4.0 attribution required**)                                                                                                                                                                                                                                                                                                      | Reuse the attribution and limits wording in Settings and the docs                                                                                                                                                  |

**Not borrowed:** the games-site banner effects, the IP estimate, the cookie, and the in-page weather panel markup. The weather chip in the games nav (location,
temperature, "rain this hour") is worth keeping in simplified form (T3).

**Caveats found while reading, to avoid in the port:** the games code mutates `document.body` and queries global ids (fine on a static page, wrong in React: use refs and
one `html` data-attribute owner); its sky is always dark-toned even by day (our app needs light and dark palettes, see T2); `setInterval` is never cleaned up (we need cleanup).

## Decisions (recommended unless you object)

1. **Storage: `localStorage`, not IndexedDB, not the backup.** Appearance is a per-device preference and must be known **before first paint** to avoid a white flash, which
   IndexedDB cannot do synchronously. Keeping it out of `ExportBundle` also avoids a bundle bump, and keeps your location out of backups that get committed to git. Key
   `julia-studyfox.appearance` (one JSON object with a `version` field; invalid JSON resets to defaults, never throws). A restore does not change your theme. Say so in Settings.
2. **No automatic IP geolocation.** Location comes from (a) a city search, or (b) one explicit "Use my location" click. Until chosen, the scene stays neutral (no
   weather) and "follow the sun" falls back as in T4. This costs one tap once, and means the app never sends your IP anywhere unprompted.
3. **Weather is opt-in and off by default.** Default scenery is **Off** (today's plain look), theme **System**. Turning on live weather shows exactly what is sent
   (rounded coordinates to `api.open-meteo.com`; typed city names to `geocoding-api.open-meteo.com`) before the first request. A fixed scene needs **no** network at all.
4. **Provider: Open-Meteo, no API key**, as in the games. Free tier is non-commercial with daily and hourly limits; one call per 30 minutes while visible is far inside it.
   Show the required CC BY 4.0 attribution link in Settings → Appearance.
5. **Scene is a backdrop, content stays readable.** Cards, dialogs and the study panel sit on translucent but high-contrast surfaces (`bg-white/90 dark:bg-slate-900/90`
   plus backdrop blur). Text contrast is computed against the surface, never the sky, and must stay at WCAG AA (4.5:1) over every scene in both themes (checked in T5).
6. **Scene colours follow the resolved theme.** The games sky is night-toned. Here, **light theme** gets a bright day sky and a soft pale night; **dark theme** gets the
   games palette. Scene and theme are separate choices: a forced dark theme with a sunny day scene shows the dark UI over a dimmed day sky.
7. **Animation default respects the OS.** `prefers-reduced-motion: reduce` starts at "Static" and a user override wins. Hidden tabs always pause. Default "Calm while
   studying" is **on** (scene animation pauses on `/study` routes) so moving visitors never compete with a question.
8. **Visitors are borrowed as-is** (birds, butterfly, frog, snow crystal, fireflies, leaf) and the UFO and shooting stars too; they are decorative and individually
   switchable only through the animation level (Full shows them, Static hides moving ones), to keep the settings small.
9. **Mapping of your wording:** "fog for rain" is read as the **fog scene** for fog and the **frog for rain** (the games site hops a frog across rainy skies). Both exist; see
   the scene table.

## Settings model

One typed object, validated with zod on read:

```ts
type Appearance = {
  version: 1;
  theme: 'system' | 'sun' | 'light' | 'dark'; // default 'system'
  scenery: 'off' | 'live' | 'fixed'; // default 'off'
  fixedScene: 'clear' | 'partly-cloudy' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm'; // used when scenery = 'fixed'
  fixedTime: 'live' | 'day' | 'dusk' | 'night' | 'dawn'; // 'live' uses the sky clock from location, else local clock
  motion: 'full' | 'static' | 'off'; // default from prefers-reduced-motion, then user override
  calmWhileStudying: boolean; // default true
  location?: { name: string; latitude: number; longitude: number; source: 'chosen' | 'device' }; // coordinates rounded to 2 dp
};
```

Resolved at runtime (not stored): `resolvedTheme: 'light' | 'dark'`, `scene`, `skyStage`, and the CSS variables. `html` carries `data-theme`, `data-scene`,
`data-sky-stage`, `data-motion` and `data-paused`; **nothing else reads the raw setting**.

### Scenes (borrowed set)

| Scene           | Day                                  | Night                            | Visitor                 |
| --------------- | ------------------------------------ | -------------------------------- | ----------------------- |
| `clear`         | sun on its arc, birds, butterfly     | stars, moon, shooting stars, UFO | birds, butterfly (day)  |
| `partly-cloudy` | dimmer sun, drifting clouds, birds   | fewer stars, moon, clouds        | birds, butterfly (day)  |
| `cloudy`        | grey drift                           | dark drift                       | birds (day), leaf       |
| `fog`           | banded mist                          | banded mist                      | fireflies               |
| `rain`          | falling streaks, grey sky            | falling streaks, darker          | **frog hopping across** |
| `snow`          | falling flakes                       | falling flakes                   | snow crystal            |
| `storm`         | dark sky, heavy rain, **no flashes** | dark sky, heavy rain             | fast leaf               |

## Slices

Each slice is one PR, ships working on its own, and leaves defaults unchanged (plain look) until its own toggle is used.

### T1 — Appearance foundation: forced light/dark and system (S–M)

No network, no scenery. Valuable alone.

- Add `@custom-variant dark (&:where([data-theme='dark'], [data-theme='dark'] *));` to `index.css` and move the `.md` `prefers-color-scheme` block to
  `[data-theme='dark'] .md …`. Set `color-scheme` on `html` to the resolved theme.
- New `features/appearance/`: `appearance.ts` (zod schema, `loadAppearance`, `saveAppearance`, defaults, corrupt-data reset), `useAppearance.tsx` (context with
  `matchMedia('(prefers-color-scheme: dark)')` listener; writes `data-theme` on `html`), and a tiny pre-paint script in `index.html` (inline `<script>` before `#root`,
  or `public/appearance-init.js`; the CSP has no `script-src`, so either works) that applies the stored theme before React mounts.
- Settings → **Appearance** section: Theme (System, Light, Dark) with the note that backups do not include it. A compact toggle in the nav is optional and can wait.
- **Tests.** Unit: schema defaults and corrupt JSON; system change event flips the resolved theme only in `system` mode. e2e: set Dark with an OS light preference,
  reload, assert `data-theme="dark"` on first paint and that a Markdown link and highlight are dark-styled (the `.md` block regression).
- **Done when:** forcing each theme works app-wide including Markdown, KaTeX and dialogs, with no flash on reload, and `npm run verify` is green.

### T2 — Scenery engine, fixed scenes and animation control (M)

Still no network.

- Port `weather.css` to `styles/scenery.css` and the markup to `components/Scenery.tsx`, mounted once in [AppShell.tsx](../../apps/web/src/components/AppShell.tsx)
  as `position: fixed; inset: 0; z-index: -1`, rendered only when `scenery !== 'off'`.
- Pure `sky.ts`: `computeSky(now, periods, isDay)` ported from `updateSky`, plus the **fixed time** mapping (day, dusk, night, dawn → fixed `light/twilight/stage`).
  `weatherCode.ts` with the code→scene map (used by T3).
- **Theme-aware palettes:** add light-theme variants for the sky gradients (bright day, pale night); keep the games palette for dark. Re-key every `body[data-weather]`
  selector to `html[data-scene]` and `body[data-sky-stage]` to `html[data-sky-stage]`.
- **Translucent surfaces** ([Decision 5](#decisions-recommended-unless-you-object)): a shared surface class used by `AppShell`, dialogs, cards and the study panel; audit
  the 19 files that use `bg-white`/`dark:bg-slate-*` and change only surfaces, not buttons or inputs.
- **Motion:** `motion` setting, `prefers-reduced-motion` default, `html[data-paused]` on `visibilitychange` and on `/study` when `calmWhileStudying` is on. Static mode
  shows the scene without any `animation` (stars stay, moving visitors hidden), as in the games CSS reduced-motion block.
- Settings → Appearance: Scenery (Off, Live weather [disabled until T3], Fixed), scene and time-of-day pickers, Motion (Full, Static, Off), Calm while studying.
- **Tests.** Unit: `computeSky` for the five stages, polar day/night fallback, fractional-offset timezone (ported from the games tests); `Scenery` renders nothing when
  off, sets `data-scene`, and has no `animation-play-state: running` when paused (jsdom: assert the `data-motion`/`data-paused` attributes, not computed styles). e2e: pick
  Rain + Night and assert `data-scene="rain"`, that it persists across reload, and that study questions remain answerable with the scene on (round-trip spec subset).
- **Done when:** every scene and time of day renders in both themes, text over any scene passes the T5 contrast check, and CPU stays near idle with motion Off.

### T3 — Location and live weather (M)

The only slice with network calls. Write **ADR 0006 — Optional weather requests** first (amends ADR 0001 and the "no network requests" sentence in
[02-architecture.md](../../docs/02-architecture.md); records Decisions 2–4; lists exactly the two hosts).

- `openMeteo.ts`: `fetchWeather(location, signal)` and `searchCities(name, signal)` with zod schemas, 6.5 s abort, `credentials: 'omit'`,
  `referrerPolicy: 'no-referrer'`, rounded coordinates, 2-hour staleness rejection, throw on unknown code. Cache the last good result (`code`, sun periods, `fetchedAt`)
  in `localStorage` so a reload shows the scene immediately and an offline start shows it until stale.
- `useWeather()` hook: refresh every 30 minutes while visible and on tab return if due; abort on location change; ignore late responses (the games `locationRevision`
  guard); on failure, **neutral scene** (never another city's weather) and a visible, non-blocking status in Settings. Clean up every timer.
- **Location UI** in Settings → Appearance: city search (5 results), "Use my location" (single `getCurrentPosition`, no high accuracy, 8 s timeout), "Forget location".
  Rounded coordinates only. A short privacy note lists what is sent where and links the Open-Meteo terms and CC BY 4.0 attribution.
- **CSP:** add `connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com` (and keep it minimal; B9 will add its own provider). Add a
  `default-src 'none'`-style review: confirm nothing else breaks (dev server websocket for Vite HMR needs `ws:` in dev only; check `vite.config` and prefer a build-time CSP
  or a dev exception rather than loosening production).
- **Nav chip** (optional, small): location, temperature and "rain this hour" as in the games nav; links to the Appearance section.
- **Tests.** Unit (fetch mocked, no network): code mapping incl. unknown code; invalid, stale and failed responses leave the scene neutral and do not substitute another
  place; late response cannot overwrite a newly chosen city; refresh throttling and hidden tab; rounding to 2 dp; corrupt stored location is dropped. e2e with
  `page.route` mocks: with scenery **Off or Fixed**, assert **zero** requests to any non-local host (extend the style of `local-images.spec.ts`); with Live on and a mocked
  rain response, assert `data-scene="rain"` and that only the two allowed hosts were requested. **Tests must not hit the real network.**
- **Done when:** Live weather works for a chosen city, failure and offline degrade to neutral, the zero-request guarantee holds when it is off, and the ADR and
  architecture doc are updated.

### T4 — Automatic light/dark by the sun (S–M)

Depends on T1 and T3 (T2 not required).

- `theme: 'sun'` resolves to **dark between sunset and sunrise** at the chosen location using the cached sun periods from T3 (re-evaluated every minute and on tab
  return, switching at the event, no 45-minute ramp: a theme must not flicker). Reuse `computeSky` for the periods, so scene and theme agree.
- **Fallbacks, in order:** no location or no data → use the **OS preference**; polar day/night → use `is_day`; stale cache (older than 24 h) → OS preference. Show
  which source is active ("Following the sun in Warsaw", "No location: following your system") in Settings.
- **Tests.** Unit with fake timers: switch exactly at sunset and sunrise; DST day; polar fallback; no location falls back to the system value; changing location
  re-resolves. e2e: mocked weather with sunset one minute away flips `data-theme` without reload.
- **Done when:** the theme changes by itself at sunset and sunrise and falls back safely without location.

### T5 — Polish, accessibility, performance and docs (S)

- **Contrast audit:** axe or a scripted check on Decks, Deck, Study, Settings and a dialog, over each scene × {light, dark} × {day, night}; fix surface opacity where
  below AA. (If adding `@axe-core/playwright` is unwanted, the check can be a small Playwright script on computed colours.)
- **Performance:** profile with Full motion; target well under 5% of one core on an idle page, nothing animating off-screen, no layout-triggering animations
  (the games CSS already animates only `transform` and `opacity`). Verify motion Off and hidden tab reach about zero.
- **Accessibility:** the scene is `aria-hidden`; settings are labelled controls; the live-weather status is `role="status"`; keyboard focus rings stay visible on
  translucent surfaces.
- **Docs:** README "Appearance" section, [02-architecture.md](../../docs/02-architecture.md) (Security: the only network calls, how to turn them off), a new
  [03-data-model.md](../../docs/03-data-model.md) note that appearance is **not** in the bundle, [04-study-engine.md](../../docs/04-study-engine.md) mention of "calm while
  studying", the area map in [08-test-plan.md](../../docs/08-test-plan.md), and the Phase 2 line in [06-roadmap.md](../../docs/06-roadmap.md).
- **Done when:** the contrast and performance checks pass and docs match behaviour.

## Risks and how the plan handles them

| Risk                                                         | Handling                                                                                                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| First network feature erodes the "no network" guarantee      | Off by default, one ADR, explicit `connect-src`, zero-request e2e when off, two named hosts only                                          |
| Location leaks into git via backups                          | `localStorage` only, never in `ExportBundle`; unit test that `createBackup` output contains no appearance or location keys                |
| Scene hurts readability of cards                             | Translucent high-contrast surfaces, contrast audit in T5, calm-while-studying default                                                     |
| Motion triggers discomfort or burns battery                  | Reduced-motion default, Off level, hidden-tab pause, no flashing, transform/opacity-only animation                                        |
| Forced theme ignores part of the UI                          | `@custom-variant` redefinition plus the `.md` block move in T1, with a regression e2e; grep for remaining `prefers-color-scheme` after T1 |
| Open-Meteo changes, rate-limits or goes down                 | zod schema fails closed to neutral; 30-minute refresh; cached result; visible status; provider confined to `openMeteo.ts`                 |
| Bundle size and CSS growth (about 280 lines CSS, small SVGs) | Scenery is a lazy chunk (`React.lazy`) loaded only when scenery is not Off                                                                |
| Vite dev server needs websocket under a stricter CSP         | Handle in T3 explicitly (dev-only allowance), never relax production CSP                                                                  |

## Open questions

1. Is the nav chip (location, temperature, rain chance) wanted, or is Settings-only enough? Recommended: Settings-only first, chip later.
2. Should "follow the sun" also offer **fixed hours** (for example 19:00–07:00) for users without a location? Recommended: not now; the OS fallback covers it.
3. Should the scene be visible on the study page at all, or only when idle? Recommended: visible but calm (paused) by default, as in Decision 7.
4. Is a manual quick toggle in the nav (sun/moon icon cycling System → Light → Dark) wanted in T1? Recommended: yes, it is tiny and makes the feature discoverable.

## Not in scope

Weather inside cards or the scheduler; any backend or API key; automatic IP geolocation; sound or notifications; syncing appearance across devices; a general
theme-colour editor (accent colours, custom palettes); lightning or other flashing effects.

## Docs to update as slices land

[README.md](../../README.md), [02-architecture.md](../../docs/02-architecture.md), [03-data-model.md](../../docs/03-data-model.md),
[04-study-engine.md](../../docs/04-study-engine.md), [08-test-plan.md](../../docs/08-test-plan.md), [06-roadmap.md](../../docs/06-roadmap.md), a new
`../../docs/adr/0006-optional-weather-requests.md`, and the [backlog index](../README.md) (move this file to `partially-done/` with the first merged slice, to `done/` with the last).

## Progress log

| Slice | Status | Date       | PR / note                                                                                                                                                                                                                                                                                                                                                                                  |
| ----- | ------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T1    | done   | 2026-11-30 | PR #13 (Studyfox shell). Light is the default (not System), as the new look is light; Dark and Match my device are chosen in Settings or with the top bar button. Key `julia-studyfox.theme`; no pre-paint script was needed because `ThemeProvider` applies the theme during the first render. `.md` dark block moved; e2e `shell.spec.ts` covers default, reload and live device change. |
| T2    | done   | 2026-11-30 | Scenery engine (`features/scenery`), fixed scene and time, animations on/off, calm while studying, translucent surfaces. e2e in `shell.spec.ts`. Contrast audit left to T5.                                                                                                                                                                                                                |
| T3    | done   | 2026-11-30 | [ADR 0008](../../docs/adr/0008-optional-weather-requests.md), `features/weather`, CSP `connect-src` at build time, network guard exception, e2e `weather.spec.ts`. The Home chip landed with it.                                                                                                                                                                                           |
| T4    | open   |            |                                                                                                                                                                                                                                                                                                                                                                                            |
| T5    | open   |            |                                                                                                                                                                                                                                                                                                                                                                                            |
