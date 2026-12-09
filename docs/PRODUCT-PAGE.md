# Calibugan public product page

## Authorized outcome

The owner requested a sophisticated, understandable page that explains what Calibugan solves and offers to law firms, and expressly requested publication at `https://calibugan.vercel.app/product` on 9 December 2026. This is the publication authority for this page. It does not authorize other announcements, outreach, new commercial promises, or changes to account access.

The page is built from verified production commit `df6f40ef541768935a04d0749473a07711f229a6`, tree `4dfeba07000e356ceb9914e97fca7517d324f56c`, in private repository `besfeng23/Calibugan` (ID 1487397833). Baseline deployment: `dpl_EN2QMF4B2kKHFN1q7SLuZxaMEK8Z`, Vercel project `prj_FuL2JChR4yzwUj8Rafi0oRUys20q`. The current production branch is `calibugan/private-chambers`.

Pandora retrieval for project `calibugan` returned `403 project_not_allowed`. No alternate project was used and no successful Memory writeback is claimed. GitHub source, provider identity, existing verification evidence, and this source record supply the scoped delivery evidence.

## Scope and acceptance

- An isolated public page with complete semantic HTML, local fonts, page-specific CSS and progressive enhancement.
- Exact `/product` and `/product/` routing, with `/product.html` retained; self-only security policy and local route parity.
- Explain the matter workflow, attorney/client separation, useful capabilities, and current access limitations.
- Illustrations contain only explicitly fictional examples. No customer data, real private screenshots, authenticated API calls, third-party analytics, or new dependencies.
- Desktop and phone rendering, narrow-screen overflow, keyboard interactions, reduced motion, no-JavaScript content, real CTA destinations, route/asset/CSP health, and exact release identity must be checked.
- Existing CI supplies regression coverage for attorney/client access, MFA, privacy, documents, and public inquiries. No changes to those implementations or provider/database settings are in scope.

## Claims and evidence

All claims below refer to the current authenticated practice implementation, observed 9 December 2026. Review on any material capability or access-policy change. The public page is an explanation, not a new service commitment.

| Claim                                                                           | Source basis                                                                                 | Qualification                                                                                            |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Intake, conflict review and engagement are distinct decisions                   | `app/portal-service.mjs`, `preview/portal-office.js`, `docs/AUTHENTICATED-PORTAL.md`         | Counsel makes the decision; no automated clearance or firm-wide conflict guarantee.                      |
| A matter holds its brief, parties, notes, drafts, dates, documents and activity | Same sources                                                                                 | The attorney's authorized records; no shared team workspace or collaborative editing claim.              |
| Dates can be recorded, confirmed, revised and completed with source context     | Same sources                                                                                 | No legal deadline calculation, court synchronization, or guaranteed reminders.                           |
| Clients see active snapshots expressly released to their account                | `app/portal-service.mjs`, `docs/LIVE-CLIENT-ACCESS.md`                                       | Private notes/drafts excluded. Revocation stops future access, not already downloaded copies.            |
| Fees and expenses can be recorded and separately summarized for clients         | `app/portal-service.mjs`, `preview/portal-office.js`                                         | No paid/outstanding balance, accounting, trust ledger, invoicing or payment collection.                  |
| Supported originals can be stored and downloaded with integrity checking        | `docs/PRIVATE-DOCUMENT-TRANSFERS.md`                                                         | PDF/PNG/JPEG, bounded transfer/storage; no malware or authenticity certification.                        |
| A selected matter can be exported as an encrypted recovery copy                 | `docs/OPERATIONS-RECOVERY.md`                                                                | Manual selected-matter recovery copy, not automatic system backup.                                       |
| Authenticator verification is required for attorney and client access           | `docs/REQUIRED-AUTHENTICATOR.md`, `app/portal-session.mjs`, required authenticator migration | Existing account and record permissions still apply; no absolute security guarantee.                     |
| Signing out clears private views across open tabs                               | `preview/portal-session-sync.js`, `scripts/portal-session-browser.mjs`                       | Current deployed implementation and browser regression evidence.                                         |
| Public consultation requests can enter a private inquiry inbox                  | `docs/PUBLIC-CONSULTATIONS.md`, `preview/consultation.html`                                  | Legal inquiry to the current practice; no booked appointment or engagement. Not a product sales channel. |

No customer results, testimonials, pricing, certifications, regulatory approvals, legal privilege guarantees, enterprise tenancy, automated research, artificial intelligence, deadline calculation, or payment processing are claimed.

## Availability and routes

General new-account email registration and password recovery are not active under the owner's current built-in Supabase sender choice. MFA is active independently. Current access is for approved accounts; no self-service firm onboarding is promised.

- Primary page actions explain the workflow or open `/?workspace=reference#today`, explicitly labelled a fictional browser sample.
- Attorney and client links use `/portal.html#office` and `/portal.html#client`.
- `/` remains the public practice profile. Its existing legal consultation route is not repurposed as a software sales/demo channel.
- Existing global indexing and cache policy are preserved. This release does not enable search indexing for the private practice deployment.

## Release and rollback

The builder is OpenAI ChatGPT. A different-vendor review is required for the exact public page candidate, alongside exact-head CI and rendered acceptance. Review must not include credentials, customer records, or unrelated private source.

Merge only the scoped page change into the production branch after those gates. Read back the exact merge commit, Vercel deployment and canonical alias, then verify the served page, interactions, response headers and destinations. Existing production authentication and data remain unchanged.

Rollback is a scoped revert of the product-page commit/PR, or redeployment of the recorded baseline if a routing incident requires it. Do not revert mandatory MFA or any database migration. Final release identifiers and evidence belong in the PR completion record.
