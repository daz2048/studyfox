# ADR 0012 — Opt-in Google Analytics

**Status:** proposed, blocked on delivery validation · **Date:** 2026-12-10 · **Related:** [ADR 0001](0001-browser-only-indexeddb.md), [ADR 0008](0008-optional-weather-requests.md), [GitHub Pages](../09-github-pages.md)

## Context

Studyfox wants to count visits to app sections on Pages without giving Google access to cards or study data. Live weather is an existing, separate
network exception that is on by default. Studyfox does not currently load Google Analytics.

## Proposed boundary

- Allow GA4 only on the configured production site and only after an affirmative, device-local choice. Provide accessible accept and decline
  actions on first visit, and let people enable or withdraw in Settings. Missing, dismissed or unknown consent means off. Never include the choice
  in IndexedDB or exported backups.
- Do not run Google's remote script in the app document. The candidate is a dedicated static document in an opaque sandboxed frame
  (`allow-scripts`, without `allow-same-origin`), with no referrer and its own restrictive CSP. Serve a real document at a fixed URL, not an
  `about:srcdoc` document that can inherit the embedding page's base URL. Pass only an allowlisted section or route template, including a fixed
  unknown-route fallback. Never pass raw paths, IDs, queries, hashes, document titles, referrers, cards or study data.
- After consent, send one explicit page view for the current route and one per actual navigation. Disable automatic page views, enhanced
  measurement and advertising features. Audit vendor-generated events and network requests as well as manual page views; do not assume configuration
  flags alone constrain what the tag sends.
- On withdrawal, stop feeding the isolated document and remove it, including during load. Do not retry failed loads or replay offline events.
  Verify that no new requests begin after withdrawal, and remove only analytics-owned cookies where feasible. Withdrawal cannot recall data
  already sent.

GA4 is not anonymous. Google can receive an IP address, browser and device metadata, analytics identifiers and the normalized section.
Before activation, the owner must review GA retention, data sharing, data redaction, regional settings, data processing terms and applicable
consent and privacy-notice requirements. The privacy notice and consent controls must be available in all supported languages.

## Validation and release gate

A Chromium probe loaded Google's public tag for a synthetic measurement ID in an opaque frame on a synthetic `/studyfox/` site. The initial
tag request carried no referrer or cookie. The frame could not access the parent document or URL, IndexedDB, localStorage or `document.cookie`.
The tag did not attempt a collection request for that synthetic ID, so the probe establishes neither GA delivery nor the shape of real collection
requests. No events were sent to Google.

Keep the exception disabled until an owner-authorized test stream demonstrates delivery under isolation. Inspect all attempted requests and
cookies, including automatic events, reload, SPA navigation, offline use and withdrawal during and after load; confirm the intended events in
GA Realtime. Use the resulting endpoint and resource-type evidence to restrict the frame CSP and network guards without widening the app
document's Google permissions. A direct browser implementation of the
[GA4 Measurement Protocol](https://developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events)
is not a fallback: its API secret must not be put in a public static build.
