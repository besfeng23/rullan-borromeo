# Calibugan cumulative private source checkpoint

Baseline: `5559d14d01eecb848badb14f171e3213502797c5`, plus the previously delivered responsive drawer checkpoint. This source-only review artifact has not been deployed or accepted as a release.

## Source changes
- Four-pillar navigation, review-first Desk, split Matters, four tabs, consolidated legacy hash destinations, Sample Workspace popover and searchable command palette.
- Shared native drawer retained and applied to form workflows. New contenteditable working-document editor renders and serializes the legacy plain-text format without presenting markup instructions.
- Public Chambers hero, reserved-address consultation submission with local receipt, explicit consent and persisted consultation particulars. Public identity and credential opt-in read from a restricted worker projection.
- Additive `db/004.sql` and practice operations: counsel settings, fee/expense ledger in integer centavos, research references, typed client releases, approved file snapshots, recipient-specific download, deadline reproposal/revocation. Existing browser session keys, expiry and IndexedDB namespace retained. Migration failure is surfaced without automatically starting a fresh session.
- Fresh Bohol sample fixtures; existing workspaces are not reseeded. Browser regression script updated for new navigation, workflow, client denial, reset and viewport checks.

## Executed checks (Node 22.16.0, npm 10.9.2)
- `npm run check`: PASS, nine JavaScript source/script syntax checks.
- `node --check test/calibugan-demo.test.mjs`: PASS.
- `node --test test/design.test.mjs test/tenant-registry.test.mjs test/practice.test.mjs`: PASS, 18/18.
- `npm ci --offline --ignore-scripts`: FAIL, ENOTCACHED (xtend@4.0.2). Online retry timed out.
- `npm test`: FAIL to load PGlite-dependent test file; 18 dependency-free tests pass, 1 test-file load failure.
- `npm run build`: FAIL to load esbuild dependency.
- `node scripts/browser-check.mjs`: FAIL to load Playwright; Chromium never started.

## Outstanding verification / limitations
- Node 24 lockfile install, PGlite migration and end-to-end database tests, build, Chromium viewport and interaction tests, and GitHub Actions CI have not run successfully in this environment. No measured viewport widths or browser error count is claimed. The SQL and worker changes are not runtime-certified.
- Populated v3 migration test is included at the database level; actual browser IndexedDB v3 upgrade/reload/export/reset/reload remains to be exercised with a baseline browser fixture. The new browser suite is written but unrun, and should be debugged in the coordinating runner rather than treated as passing.
- Retained locally licensed Instrument Sans/Serif assets rather than adding unavailable Newsreader/Inter font binaries. Legacy common stylesheet and some heritage rules remain with new overrides; full visual consolidation and visual QA outstanding.
- Internal staged file attachments remain tab-local as in the baseline; explicitly released file snapshots are designed to persist. Payment evidence is a private reference field, not an uploaded receipt vault. Revocation prevents new downloads; it cannot retract a previously downloaded copy.
- Existing public preview noindex headers are not an access gate. Keep this artifact private; no publication or production credential claims are authorized.

## Node 24 handoff
```sh
npm ci
npm run check
npm test
npm run build
npm install --no-save --package-lock=false --ignore-scripts playwright@1.58.2
npx playwright install --with-deps chromium
node scripts/serve.mjs
# in another terminal:
node scripts/browser-check.mjs
```
The existing private preview GitHub Actions workflow already contains these steps. Do not publish or deploy before migration and privacy gates pass.
