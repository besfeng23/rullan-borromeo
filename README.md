# Calibugan · Private practice workspace

Calibugan provides a public attorney profile and an authenticated attorney and client portal. The private portal requires a verified Supabase Auth account and authenticator verification before opening server-backed records. On their next sign-in, accounts without a verified authenticator must set one up; accounts with an authenticator enter its current code. Every private record operation also requires the account's current approved membership and the relevant scope, role and record permissions. A Vercel deployment login does not grant practice access.

A separate **fictional browser reference** retains the original sample workflows. Its local records are not uploaded to the private portal. Use fictional details only in that reference and in the authenticated Review workspace.

## Source and release identity

The application source is on [`calibugan/private-chambers`](https://github.com/besfeng23/Calibugan/tree/calibugan/private-chambers) in `besfeng23/Calibugan` (repository ID `1487397833`). A download of the default `main` branch can contain only the placeholder README. Select the application branch when inspecting or exporting the working product. The default-branch setting is a repository operation and is not changed by this source file.

The 9 December client-readiness candidate adds private object storage, quarantine and a narrowly scoped ClamAV worker behind a disabled activation gate. It retains the existing file IDs, records, releases, one-MiB transfer API and encrypted recovery format. The application can stage this source without moving existing data or enabling a scanner. Read [private object documents](docs/PRIVATE-OBJECT-DOCUMENTS.md) and the [delivery record](docs/CLIENT-READINESS-DELIVERY.md) before activation. Source implementation and local verification do not establish a production deployment. This candidate incorporates the exact source tree of the required-authenticator release deployed on 9 December; combined local checks do not establish publication of these document changes.

## Matter review candidate

[Changes requiring counsel’s review](docs/MATTER-REVIEW.md) covers the decision queue, verified originals, impact checks, delegated work, private drafting and separately approved client releases. New commands are staged with database lockdown and a server-side feature switch. Existing access does not enroll a new firm. See the [email readiness checks](docs/EMAIL-READINESS.md) and [pilot evaluation](docs/PILOT-EVALUATION.md) for the remaining operational proof.

## Open the workspace

- `/product` · **Product overview.** A public explanation of the matter workflow, controlled client releases, supported capabilities and current access boundaries. Illustrations use fictional details; the page does not access account or practice data.
- `/` or `/#site` · **Public attorney profile.** Preparation information and links to the private portals and consultation form.
- `/consultation.html` · **Consultation request.** A bounded public submission enters the private practice inbox. An attorney must review and explicitly import it before conflict review; submission does not establish engagement or book an appointment.
- `/portal.html#office` · **Attorney workspace.** Approved author accounts can record inquiries, review conflicts and engagement, manage matters and docket items, and maintain private documents and records.
- `/portal.html#client` · **Client portal.** Approved recipients can read only active records expressly released to their account.
- `/portal.html#manage` · **Client releases.** Authorized authors approve an exact recipient-bound snapshot or revoke an existing release.
- `/portal.html#account` · **Account details.** Change the current account's display name without changing verified email or permissions.
- `/portal.html#recover` · **Password recovery.** Available when provider email delivery has been verified and activated; existing sign-in remains available independently.

The portal offers only the workspaces returned by the authenticated account's memberships. **Live practice** requires expressly approved live membership; **Review workspace** contains fictional records. Attorney and client access are distinct permissions, even when both are approved for one account. This documentation describes supported behavior, not a claim that any account grant or deployment has already been applied.

Private intake is an attorney operation: an authorized author can record an inquiry, or review a request from the separate public consultation endpoint, before a client account is bound. Conflict and engagement decisions remain separate. An exact-email, expiring invitation can enroll a verified client for that matter with explicit acceptance when email delivery is operational. None of these actions books an appointment. Google file references open under Google's existing permissions; saving a link does not connect or synchronize a Google account.

Private documents support bounded, resumable 25 MiB transfers and current-authorization checks on each downloaded part. An owner can download an encrypted recovery copy of one selected matter; its passphrase remains on the device. These capabilities retain original records and require separately approved releases before clients can see them.

See the [authenticated portal documentation](docs/AUTHENTICATED-PORTAL.md) and [live client access contract](docs/LIVE-CLIENT-ACCESS.md) for the server and permission boundaries.

### Local development

With Node.js **24** and npm:

```sh
npm ci
npm run check
npm test
npm run build
node scripts/serve.mjs
```

Open **http://127.0.0.1:4173/** in a current browser. The development server listens only on the loopback interface. If npm cannot write to its default cache, choose a writable one, e.g. `npm ci --cache /tmp/calibugan-npm-cache --no-audit --no-fund`. For the separately bundled built review copy, dependencies and installation are unnecessary: run `node scripts/serve.mjs` directly from the unzipped folder. Opening the HTML as a file will not start the PGlite worker. Authenticated operation additionally requires a configured API runtime and identity/data provider; the portal browser acceptance tests use an intercepted transport.

## Fictional browser reference

- `/?workspace=reference#today` · **Reference Attorney Desk.** Review the fictional Dauis inquiry or verify the sample MTCC matter's proposed date.
- `/?workspace=reference#site` · **Reference public profile.** Save a fictional consultation in this browser. Its receipt records it in the same local workspace; nothing is sent to a law-office inbox.
- `/?workspace=reference#client` · **Reference client view.** Shows material deliberately approved for a synthetic recipient. This is not an authenticated client session.

Localhost also opens the reference workflows directly through `#today`, `#site` and `#client`. The reference uses local licensed typefaces, bundled assets and a browser database. It can run without an external service once built. Research citations open only when the user chooses them. The authenticated portal remains a separate server-backed application.

### Review one fictional reference case

1. On the chambers page, submit fictional details using an address ending in `.example` or `.test`; keep the local receipt. In Clients, search the submitted parties, record a conflict decision with a rationale, then separately approve the engagement. Only then can a matter be opened.
2. Add a proposed deadline with its source. Suggestions are editable calendar-day arithmetic, **not legal deadline determinations**. Attorney confirmation is separate. Rescheduling a confirmed hearing or deadline requires fresh confirmation and retracts an obsolete, previously shared milestone.
3. In Client Updates, choose the recipient and the exact text to release. Check `/#client` for the default synthetic recipient `client@example.test`. Revoke in the office and reload the portal. An old download request is checked again; it does not resurrect the document. A copy already downloaded to a person's device cannot be recalled.
4. Billing separates fees and liquidation of expenses; amounts are stored as integer centavos. The ledger and proof do not become client-visible automatically. Deliberately release a separately worded statement if needed.
5. In Settings, preview Solo or Firm mode; the firm name, address, and contact particulars require attorney confirmation. Public credentials are **off by default**. The pleading block includes confirmed particulars only and labels an incomplete result. Team slots do not invite or authorize anyone. No notarial service is offered.
6. Export reads the actor's current authorized records. Private signature particulars, payment proof references and attachments are never included in the general export. Reset starts fresh synthetic records in this browser, never in a remote database.

### Browser reference persistence and privacy

The existing `lp-demo-browser-v1` and optional `lp-calibugan-reference-v1` session keys, `lp-exp-<key>` expiry records and PGlite IndexedDB namespace are preserved. Existing version-3 databases and the prior ChatGPT cumulative version-4 databases upgrade in place to version 5 without reseeding; their approved text releases continue to read as updates. Only freshly created or explicitly reset samples receive the new Bohol fixtures. Sessions retain the existing 30-minute expiry. No cross-browser sync, backups, production authentication or confidential retention are claimed.

SQL row policies and worker operations restrict practice settings, assigned matters and research, ledger proofs, recipient-specific documents and date releases. The client returns an allowlisted projection of active approved updates, snapshot text documents, confirmed milestones and separately approved fee summaries. It does not fetch case notes, conflict decisions, working drafts, raw billing or private evidence. This protects the **sample's behavior**; a client-side, role-switchable demonstration is not an authentication or confidentiality boundary against someone controlling that browser.

## Engineering and verification

Source lineage: private `besfeng23/Calibugan`, base commit `5559d14d01eecb848badb14f171e3213502797c5` on `calibugan/private-chambers`, continuing both the saved responsive drawer checkpoint and the later phase-2/3 cumulative review archive. The latter's original migration 004 is retained verbatim; additive migration 005 upgrades its browser reference records and snapshots. The PGlite and work item/decision engine is retained for that reference. Earlier shared core provenance is `besfeng23/legal-platform@2cd26d88f20887c89767752bcbc1a2ca4a334480`.

- `npm run check`: syntax checks every first-party JS/MJS file in the app, preview, worker, scripts and tests. There is no TypeScript project here.
- `npm test`: Node test suite including the authenticated portal's service/session boundaries and rendering, plus PGlite, v3 compatibility, release decisions, approvals, typed snapshots, revocation, role isolation, private evidence and reference exports.
- `npm run build`: bundles the browser worker and local WASM/data, then copies the active HTML, styles, modules, fonts and font licenses.
- `scripts/browser-check.mjs`: browser acceptance against the built preview on localhost. The workflow pins Playwright 1.58.2. To run locally, install the QA tool without changing the source lockfile, run `npx playwright install chromium`, start the server, then run `node scripts/browser-check.mjs`. The optional `CALIBUGAN_CHROMIUM` value chooses an existing Chromium executable.
- `scripts/portal-completion-browser.mjs`: focused invitation, recovery, account, document-transfer and recovery-copy acceptance using controlled transport. CI executes it in Chromium and WebKit at phone and desktop sizes. This does not constitute actual email delivery or a physical-device test.
- `scripts/portal-mfa-browser.mjs`: authenticator setup, existing-factor challenges, interrupted setup, failed codes, cancellation, cross-tab clearing and responsive access gating using simulated provider responses. Production enforcement also requires the additive authenticator database migration and current provider settings.
- `scripts/document-quarantine-ui-browser.mjs`: synthetic attorney/client-only upload, pending-check, explicit release, download, revocation and encrypted recovery at phone and desktop sizes. Its report identifies intercepted API evidence; the actual database and scanner have separate tests.
- `services/document-scanner/src/verify-clamd.mjs`: a real-daemon acceptance probe for current definitions, a clean sample, the harmless EICAR antivirus test and an optional encrypted PDF. It does not, by itself, establish hosted Storage or deployment readiness.
- Source changes and local or simulated checks do not prove applied memberships, a deployment, real account-email delivery or attorney acceptance. Those require separate evidence for the exact account, environment and release. No payment collection or appointment-booking service is implemented by these portal routes.
