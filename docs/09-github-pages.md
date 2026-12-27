# 09 — Publishing on GitHub Pages

Julia Studyfox is a static site (no server), so it can be hosted on GitHub Pages for anyone to use. Each visitor's cards stay in their own browser
(IndexedDB); the host never sees them.

Public address: **https://daz2048.github.io/studyfox/**

## How the build adapts

- `VITE_BASE` sets the address the app is served under. It is `/` by default (local use, `./start-gizmo.sh`, tests) and `/studyfox/` for Pages.
  [vite.config.ts](../apps/web/vite.config.ts) passes it to Vite as `base`; [App.tsx](../apps/web/src/App.tsx) gives the router the same `basename`.
- GitHub Pages answers an unknown address with its 404 page. The build copies `index.html` to `404.html`, so a deep link such as
  `/studyfox/coming-soon/social`, or a reload on any page, loads the app, which then shows the right screen.
- Stored data is per origin (`daz2048.github.io`), not per path: the app on Pages has its own database, separate from the one on `localhost:5173`.
  Move cards between them with Export backup and Restore (Settings).
- [e2e/pages.spec.ts](../apps/web/e2e/pages.spec.ts) builds with `VITE_BASE=/studyfox/`, serves it with Pages' 404 behaviour and checks the
  sub-address, the deep link, a reload and the logo. It runs in `npm run t -- --area pages --e2e` and in the smoke profile.

## Publishing

The repository is public and GitHub Actions deploys the site from `main`. The source branch does not need a
root `index.html`. Vite builds the deployable `index.html`, `404.html`, assets and catalogue into `apps/web/dist`.

## Search discovery

The public, indexable URLs are the app root and `/studyfox/about/`. The build puts product copy in the
initial HTML, emits the About page and `sitemap.xml` as real files, and adds canonical, Open Graph and
structured-data metadata. Personal deck, study, profile, history, search, settings and other dynamic app
screens are marked `noindex`; their IndexedDB data is never included in the public build.

`/studyfox/robots.txt` is deliberately not used as the site policy: `robots.txt`
is authoritative only at the host root
(`https://daz2048.github.io/robots.txt`), which the separate
`daz2048.github.io` user-site repository owns. That root file now advertises the
Games and Studyfox sitemaps. Also submit
`https://daz2048.github.io/studyfox/sitemap.xml` directly in Google Search
Console and Bing Webmaster Tools.

For a new Search Console property or a repository rename:

1. Choose a **URL prefix** property for the exact Pages address; a Domain
   property requires DNS control of `github.io`.
2. Download Google's `google*.html` verification file into
   `apps/web/public/`, publish `main`, and click **Verify**. Vite copies that
   file to the deployment unchanged.
3. Submit `sitemap.xml`, then request indexing for the homepage and About page.
4. Update `VITE_BASE`, canonical/Open Graph URLs, structured data and sitemap
   output before publishing a new path.
5. Run the shared audit from the `tools` repository:

   ```bash
   python3 tools/github-pages-audit/audit.py --repo studyfox
   ```

The audit fails stale canonical, Open Graph or sitemap URLs and reports missing
Search Console verification. `--strict` makes that warning fail too.

Publication includes the generated Public decks catalogue from `main`. This is the chosen publication mode for the existing repository; the catalogue
is part of both the repository and the deployed site.

The [Pages workflow](../.github/workflows/pages.yml) verifies and builds the app on pushes to `main` and deploys it to GitHub Pages. Pushes that
change only `backlog/`, `docs/` or `diagrams/` are skipped, because none of them reaches the site; every merged PR also bumps `package.json` and
`CHANGELOG.md`, so a PR merge always deploys. It can also be run manually in **Actions → Pages → Run workflow** (for example after a docs-only
push you want live anyway). Pages must use the **GitHub Actions** source.

### Automatic publishing

The workflow derives `VITE_BASE` from the repository name. Check the workflow run and the public address after deployment; approve the
`github-pages` environment if GitHub requires it. A failed verification or deployment leaves the previous site in place.

### Proposed analytics configuration

There is no GA configuration to set today. Before enabling the [isolated analytics proposal](adr/0012-opt-in-analytics.md), the owner must
select or create a GA4 property, set its time zone and currency, and create a Web data stream for `https://daz2048.github.io/studyfox/`. Use the
stream's public `G-...` Measurement ID, not an account or property number. No Google credentials or Measurement Protocol secret belong in Pages.
Disable enhanced measurement and advertising features, and review the privacy settings listed in the ADR.

Once isolation and delivery are validated, a permitted maintainer must assess how to supply the public ID only to the production Pages build.
That build must leave analytics disabled with an actionable diagnostic if the ID is missing or invalid. After an authorized deployment,
explicitly opt in on the live site and check GA Realtime or DebugView; also confirm no GA requests after declining or on a default local build.

### Publish an update by hand

1. Build and test `main`:

   ```bash
   npm run verify
   VITE_BASE=/studyfox/ npm run build -w @julia-studyfox/web
   ```

2. Replace the contents of the `gh-pages` branch with `apps/web/dist` and push it.
3. Keep Pages configured with **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`.

This branch-based method requires switching Pages back to **Deploy from a branch**. After publication, check the public address and a deep link;
switch back to **GitHub Actions** and run the workflow to resume automatic publishing.

### Moving from the old address

The new path has the same origin, so the existing IndexedDB and localStorage remain available in the same browser profile. The database and backup
identifiers have not changed. Do not clear site data to fix the old page: that can delete your cards. Once the new site is published, open the new
address directly and check your cards; restore a backup if you are using another browser profile or device.

Service-worker and installed-app scopes include the path. An app installed from the old address can still open that old address; install the app
again from `/studyfox/` and use the new shortcut. If removing an old shortcut, avoid any option that clears the site's data.

## GitHub Actions minutes

The account is on GitHub Free. Its 2,000 Actions minutes a month apply only to **private** repositories; standard GitHub-hosted runners in a
**public** repository such as this one are free and do not draw from it (GitHub reports 0 billable minutes for every run here). The limits
below keep that true and leave room for the deploy if the repository ever becomes private.

| Workflow                                            | Runs on                                                          | Minutes per run (billed if private)                                                |
| --------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Pages](../.github/workflows/pages.yml)             | push to `main` except backlog/docs/diagrams only; by hand        | about 2 of runner time, 3 billed (each job is rounded up)                          |
| [CI](../.github/workflows/ci.yml)                   | PR opened, pushed, reopened or marked ready; by hand; not drafts | about 2 for `verify`, plus about 4 for `e2e`, which starts only if `verify` passes |
| `pages build and deployment` (GitHub's own, legacy) | a push to the old `gh-pages` branch                              | about 3                                                                            |

- **Deploys come first.** Pages is the only workflow on `main`; CI does not run on `push` to `main`, because Pages already runs
  `npm run verify` before it deploys. A failed verify leaves the previous site in place.
- **No wasted runs.** CI skips draft PRs (mark a PR ready when you want checks), a new push cancels the run it replaces, and every job has a
  short `timeout-minutes` so a hung step cannot use more than 5–15 minutes. Firefox, WebKit and scale tests stay local and weekly.
- **Check usage** with `npm run actions:usage` (this month, per workflow: runner minutes, what a private repository would be billed, and a
  month-end projection; it warns at 75 % of 2,000). Account-wide usage is in **Settings → Billing and licensing → Usage**.
- **If the repository becomes private:** each merged PR costs about 3 minutes to deploy and about 6–8 per CI run, so roughly 200 PR pushes
  a month still fit. Keep the Actions budget at **$0** in **Settings → Billing and licensing → Budgets and alerts** so GitHub stops jobs
  instead of charging. If `npm run actions:usage` warns, cut CI first (keep PRs in draft while iterating, push less often, or remove the
  `pull_request` trigger and run CI by hand); leave the Pages workflow alone so merges keep deploying. Deleting the unused `gh-pages` branch
  also stops the legacy workflow, but removes the [publish-by-hand](#publish-an-update-by-hand) fallback.

## Phones: install and offline

- **Install.** [manifest.webmanifest](../apps/web/public/manifest.webmanifest) uses relative `start_url`, `scope` and icon paths, so it is valid
  under `/` and `/studyfox/` alike. On iPhone use Share, then Add to Home Screen; on Android use the browser menu, then Install app. An installed app
  is far less likely to have its data cleared by the phone; installing also asks for persistent storage. Icons in `public/icons/` were rendered
  from [favicon.svg](../apps/web/public/favicon.svg) (the maskable one has extra padding so the fox survives round masks).
- **Offline.** The `offlineWorker` plugin in [vite.config.ts](../apps/web/vite.config.ts) emits `sw.js` from [sw/sw.js](../apps/web/sw/sw.js) with a
  precache list: every emitted file except the lazily loaded public-deck JSON and the legacy KaTeX font formats, plus `public/`. Those catalogue files
  are cached the first time they are opened. The cache name carries a hash of the build, so each deploy installs a new worker.
- **Updates.** A new worker waits; the app shows "A new version is ready" with a Reload button, which asks the worker to take over and reloads.
  Cards are in IndexedDB and are never touched by it.
- **Only production builds register it** (`import.meta.env.PROD`), so `./start-gizmo.sh` and the dev e2e keep seeing fresh code. To remove a bad
  worker, publish a build whose `sw.js` unregisters itself, then revert.
- **Data is per origin**, so a phone starts empty: use Home import, Public decks, or Restore a backup made on the PC. There is no sync.
- [e2e/pages.spec.ts](../apps/web/e2e/pages.spec.ts) proves the worker under the sub-address: after one visit the app opens, reloads and navigates
  with the network off. [e2e/mobile.spec.ts](../apps/web/e2e/mobile.spec.ts) covers the phone layout and the manifest.

## What a public site must not contain

No `data/` content, no personal backups or exports, no `.env`, no browser profile. They are ignored or never committed, and `guard.privacy-paths`,
`guard.secrets` and `guard.no-network-dist` in `npm run verify` check the repository and the build. For a public repository, also keep
`data/bundles` and `data/backups` untracked (they hold your cards and study history). Review `imports_gizmo_ai/` whenever a new public snapshot is added.

The site makes no network request of its own (its service worker only serves same-origin files from the cache): the "Suggest this on GitHub" buttons are ordinary links that open GitHub in a new tab.

## Audit before this was written (2026-11-30)

- All branches and commits pushed before PR #12: no tracked data, no secrets (the secret patterns matched only two synthetic test strings), no large
  binaries except those added by PR #12.
- The author name and the GitHub no-reply address appear in every commit; that is normal for a public repository but worth knowing.
- The exporter and its fixtures are still in the repository. It is a read-only tool for backing up your own cards; Gizmo's terms forbid automated
  copying, so decide whether a public repository should carry it.
