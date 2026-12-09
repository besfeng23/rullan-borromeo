# Calibugan production readiness — 9 December 2026

## Authorized scope

Finish the four issues from the owner's completed journey verification: cross-tab sign-out privacy, email registration and recovery activation, public consultation submission, and attorney recovery return navigation. Preserve existing accounts, owner and role isolation, records, documents, releases, billing, Review/Live separation, and original workflows. The request continues the previously approved implementation and deployment work.

## Verified baseline

- Repository: besfeng23/Calibugan, provider ID 1487397833.
- Production source branch: calibugan/private-chambers; current head 2c88e0ab7170522dfdccba8adbd34916187ed3fa, tree 85c064fef6c7b029125674899604e790df62000f.
- Isolated delivery branch: calibugan/production-readiness-20261209.
- Canonical origin: https://calibugan.vercel.app.
- Dedicated current Supabase project: upvrrdllwmcrpugwwibi, Mbanatao, ACTIVE_HEALTHY.
- Prior Vercel binding: prj_FuL2JChR4yzwUj8Rafi0oRUys20q; current provider mapping must be read back before deployment.
- Pandora retrieval for calibugan failed with project_not_allowed. Do not claim current canon or writeback through this grant.

## Acceptance

1. Sign-out immediately erases private state, dialogs, identity, and rendered content in every open tab. Delayed requests and restored pages cannot repopulate stale private content. Background/focus checks fail closed.
2. Attorney and client password recovery each preserve their own allowlisted destination across request, callback, finish, cancellation, and uncertain result. Invitations remain client-only and no route changes authority.
3. Public consultation submissions persist in the correct private staff inbox with server validation, data minimization, bounded input, rate limiting, idempotent retries, and anonymous read denial. They do not automatically create engagements or release confidential data.
4. Email is enabled only after an owned sender and exact callback configuration are verified. Preserve confirmation, PKCE, one-use claims, and membership gates. Provider configuration alone is not delivery proof.
5. Required source/unit/database/browser checks run against the final candidate. Production verification binds the candidate, CI, provider deployment, and canonical domain. Synthetic records stay explicitly marked; cleanup is verified. Existing client accounts are not reset.

## Recovery

Retain baseline source and deployment identity. Prefer additive SQL with a documented forward recovery or narrow rollback. New provider settings require a redacted before/after record. Do not remove resources or overwrite existing records. No new paid services or unsolicited messages are authorized.

## Provider reconciliation and checkpoint

- The Vault-backed Vercel API proved the existing production deployment is dpl_DtYGpVSGNZpp5H63QiokBRcQdmGD on team_3yw1CN59ce4pj5SwyQGCAqN3, bound to the baseline commit above and canonical domain. Retain it as the rollback target.
- The ordinary Vercel connector returned 404 for that same authorized resource; the existing Vault credential resolved it. The Github_supabase Vault credential returned 404 for this repository, so source writes use the authorized Besfeng23 GitHub connection.
- The owner completed secure Supabase sign-in as Mark Johnson. The exact Calibugan dashboard showed custom SMTP disabled, site URL http://localhost:3000, and no redirect URLs. Site URL was corrected to https://calibugan.vercel.app and the exact https://calibugan.vercel.app/portal.html callback was added and visibly read back.
- Public Auth settings confirm email enabled, signup enabled, and email autoconfirm disabled. These confirmation settings are preserved. Sender/domain choice and real email delivery remain pending at this source checkpoint; CALIBUGAN_EMAIL_READY remains off.
- Local combined validation: 160 tests passed, syntax check and build passed. Browser suites cover simulated API behavior; real hosted proof and exact remote CI are recorded separately after release.
