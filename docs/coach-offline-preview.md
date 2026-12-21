# Coach isolated preview and offline acceptance

Run from the test checkout, never the official site directory. After CSS changes, build the local CSS first with `node scripts/build-css.mjs --purge-reviewed`. Then:

1. `node scripts/prepare-web-release.mjs .tmp/coach-preview-public` (pick a new output directory each time).
2. `node scripts/serve-coach-preview.mjs .tmp/coach-preview-public`.
3. Open the printed HTTP localhost URL in a fresh disposable browser context. It uses an OS-assigned port, isolating service worker, cache, IndexedDB and localStorage from the official site and prior previews. `?preview=<content-hash>` identifies the exact bundled assets; it is not a version number or a service-worker bypass.

The release version and cache version in source are unchanged for this preview. This is not a release: the normal release asset fingerprint/version gate must still pass before any later authorized deployment.

Run the automated browser check with `node --test test/coach-first-offline.browser.test.mjs` (Playwright plus Chromium-family test browser; use `--test-isolation=none` when Node's test subprocess is unavailable). It prepares an isolated artifact, visits Today online to install the current SW, asserts Coach has not been entered, then disables both the preview HTTP network and the browser context network. A new tab opens Coach offline and must show synthetic saved history. No AI provider, WebDAV/S3, real account, or existing user browser data is used. Offline history access does not mean that sending new questions, model search or other network functions work offline.

For normal local development use `npm run build:preview`. It builds and serves a fresh .tmp artifact and prints the fingerprinted localhost URL. Use `npm run build:preview -- --build-only` to prepare the exact static files for a QA machine. Keep the formal version untouched during review; the content fingerprint, not a release number, distinguishes each preview. The regular release workflow remains gated and should be used only when the release is approved.

Conversation acceptance: `node --test test/coach-conversations.browser.test.mjs` exercises both narrow and wide viewports with synthetic history and a mocked model. It verifies new-session context isolation, per-session drafts, pagination and local cross-session search.
