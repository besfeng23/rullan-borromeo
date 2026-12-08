# Calibugan · Private practice workspace

A private, **sample-data workspace** for a Philippine legal practice. The first screen is an attorney's desk: review a potential conflict or verify a proposed date before opening the day's schedule. Vercel deployment authentication protects the hosted workspace; it does not sign anyone into a law office, connect Google Drive, or send a message to an attorney. Do not enter real personal information, case records, payment proofs or credentials.

## Open the workspace

The protected production release is at **https://calibugan.vercel.app/**. Sample records stay in the current browser and are not shared with a law office.

### Local development

With Node.js **24** and npm:

```sh
npm ci
npm run check
npm test
npm run build
node scripts/serve.mjs
```

Open **http://127.0.0.1:4173/** in a current browser. The development server listens only on the loopback interface. If npm cannot write to its default cache, choose a writable one, e.g. `npm ci --cache /tmp/calibugan-npm-cache --no-audit --no-fund`. For the separately bundled built review copy, dependencies and installation are unnecessary: run `node scripts/serve.mjs` directly from the unzipped folder. Opening the HTML as a file will not start the PGlite worker.

- `/#today` · **Attorney Desk**. Review the pending Dauis inquiry or verify the MTCC matter's proposed date. Matters, Docket and Clients are the other three main sections.
- `/#site` · **Public-facing chambers preview**. Submit a fictional consultation in this browser. The receipt records it in this same local workspace, not a real law-office inbox.
- `/#client` · **Sample client view**. Receives only material deliberately approved for the selected synthetic recipient; this is not an account login.

The preview uses local licensed typefaces, bundled assets and a browser database. No external service is needed for the application to run once built. Research citations open only when the user chooses them.

## Review one complete case

1. On the chambers page, submit fictional details using an address ending in `.example` or `.test`; keep the local receipt. In Clients, search the submitted parties, record a conflict decision with a rationale, then separately approve the engagement. Only then can a matter be opened.
2. Add a proposed deadline with its source. Suggestions are editable calendar-day arithmetic, **not legal deadline determinations**. Attorney confirmation is separate. Rescheduling a confirmed hearing or deadline requires fresh confirmation and retracts an obsolete, previously shared milestone.
3. In Client Updates, choose the recipient and the exact text to release. Check `/#client` for the default synthetic recipient `client@example.test`. Revoke in the office and reload the portal. An old download request is checked again; it does not resurrect the document. A copy already downloaded to a person's device cannot be recalled.
4. Billing separates fees and liquidation of expenses; amounts are stored as integer centavos. The ledger and proof do not become client-visible automatically. Deliberately release a separately worded statement if needed.
5. In Settings, preview Solo or Firm mode; the firm name, address, and contact particulars require attorney confirmation. Public credentials are **off by default**. The pleading block includes confirmed particulars only and labels an incomplete result. Team slots do not invite or authorize anyone. No notarial service is offered.
6. Export reads the actor's current authorized records. Private signature particulars, payment proof references and attachments are never included in the general export. Reset starts fresh synthetic records in this browser, never in a remote database.

## Persistence and privacy

The existing `lp-demo-browser-v1` and optional `lp-calibugan-reference-v1` session keys, `lp-exp-<key>` expiry records and PGlite IndexedDB namespace are preserved. Existing version-3 databases and the prior ChatGPT cumulative version-4 databases upgrade in place to version 5 without reseeding; their approved text releases continue to read as updates. Only freshly created or explicitly reset samples receive the new Bohol fixtures. Sessions retain the existing 30-minute expiry. No cross-browser sync, backups, production authentication or confidential retention are claimed.

SQL row policies and worker operations restrict practice settings, assigned matters and research, ledger proofs, recipient-specific documents and date releases. The client returns an allowlisted projection of active approved updates, snapshot text documents, confirmed milestones and separately approved fee summaries. It does not fetch case notes, conflict decisions, working drafts, raw billing or private evidence. This protects the **sample's behavior**; a client-side, role-switchable demonstration is not an authentication or confidentiality boundary against someone controlling that browser.

## Engineering and verification

Source: private `besfeng23/Calibugan`, base commit `5559d14d01eecb848badb14f171e3213502797c5` on `calibugan/private-chambers`, continuing both the saved responsive drawer checkpoint and the later phase-2/3 cumulative review archive. The latter’s original migration 004 is retained verbatim; additive migration 005 upgrades its private records and snapshots. The stable PGlite and work item/decision engine is retained. Earlier shared core provenance is `besfeng23/legal-platform@2cd26d88f20887c89767752bcbc1a2ca4a334480`.

- `npm run check`: syntax checks every first-party JS/MJS file in the app, preview, worker, scripts and tests. There is no TypeScript project here.
- `npm test`: Node test suite including PGlite, v3 compatibility, release decisions, approvals, typed snapshots, direct downloads after revocation, role isolation, private evidence, and exports.
- `npm run build`: bundles the browser worker and local WASM/data, then copies the active HTML, styles, modules, fonts and font licenses.
- `scripts/browser-check.mjs`: browser acceptance against the built preview on localhost. The workflow pins Playwright 1.58.2. To run locally, install the QA tool without changing the source lockfile, run `npx playwright install chromium`, start the server, then run `node scripts/browser-check.mjs`. The optional `CALIBUGAN_CHROMIUM` value chooses an existing Chromium executable.
- No external access grant, real client information, live law-office authentication, payment collection or attorney approval is part of this release. No claim of hosted CI or physical Apple-device testing is implied by local verification.


## Authenticated client portal

The hosted client portal and release-management screen now use persistent recipient-scoped server records. See [authenticated portal documentation](docs/AUTHENTICATED-PORTAL.md). The original browser practice reference remains separate and must not contain confidential information.

## Persistent office
Use /portal.html#office for the authenticated practice and /portal.html#client for released client records. The browser reference is separate. See docs/AUTHENTICATED-PORTAL.md.
