# Calibugan operational completion — 8 December 2026

## Authorized outcome and baseline

The owner asked to implement the remaining work after the private portal finishing release: usable document capacity, client onboarding and password recovery, remaining real workflow verification and recovery evidence, clearer account names, and an approved public contact route.

Canonical source is `besfeng23/Calibugan`, production branch `calibugan/private-chambers`. The verified production baseline is `9de68d5849f3cf937386daece63a90e900e7a752`, tree `9db5dab523ac75692e1f01326b741ea5f49e58b6`. The local baseline `d1bac16229dcc901d45d7b8a336f7c8ffb1b1d40` has the same tree. Build on isolated branch `calibugan/completion-20261208`.

Production remains the existing Mbanatao Vercel project `prj_FuL2JChR4yzwUj8Rafi0oRUys20q`, canonical origin `https://calibugan.vercel.app`, and dedicated Supabase project `upvrrdllwmcrpugwwibi`. No new paid service, provider migration, bulk permission grant, or deletion is in scope.

Pandora retrieval returned no fresh canonical context. Source, prior PR #3 and current provider readbacks are the authority. Do not claim successful Pandora writeback without an authorized project grant and readback.

## Delivery boundaries

- Preserve existing sign-in policy, all six memberships, original documents, release snapshots, owner isolation, scoped recipient access and audit history.
- Client invitation acceptance must bind an individually verified email to a one-time, expiring, revocable invitation and its exact scope/matter/issuer. Client enrollment never grants attorney or review-operator authority.
- Recovery must use the identity provider's verified flow. It must not provide an administrator password bypass or expose tokens in logs, browser storage, analytics, or application output.
- Document transfers must fit platform request limits, enforce bounded size/quota, remain private, retain existing files, and check current owner/recipient/release authorization for subsequent reads. No permanent public file URLs.
- Test data is unmistakably fictional and stays in Review or rollback-only isolated fixtures. No real client record, message, calendar invitation, payment or notification is sent during testing without specific authority.
- A confirmed public contact destination is required before publishing it. The previously supplied private outreach number is not treated as public publication approval.
- Google OAuth consent and shared staff access are separate product/provider decisions; preserve the currently accurate links and individual-owner access unless explicitly resolved.

## Acceptance evidence

1. Source: syntax, meaningful unit/integration/SQL/RLS tests, production build, no secrets, additive migrations and rollback.
2. Identity: anonymous/wrong role/wrong email/wrong scope/replay/expiry/revocation denials; accepted client has recipient-only access; account display changes never alter verified identity or privileges.
3. Documents: representative larger PDF transfer, retry consistency, quota/concurrency bounds, immutable content integrity, approved-release download and revocation, old-file compatibility.
4. UI: usable phone and desktop forms, focus/Escape/scroll behavior, progress and error states, confirmed versus proposed dates, no state bleed between scopes.
5. Runtime: actual authenticated Review upload/download/release/revoke, docket confirm/revise/complete, fee/expense persistence, cleanup with retained audit, exact production deployment and CI.
6. Recovery: demonstrate a synthetic restoration round trip without overwriting production records; report provider backup capability separately from application-level recovery proof.
7. Independent review: different-vendor review anchored to the candidate; adjudicate findings against source and tests.

Physical-device testing and the intended attorney's personal acceptance cannot be inferred from browser viewport tests. Email delivery cannot be inferred from a generated link or mocked provider response. Record exact tested scope and any missing external evidence.

## Recovery and release order

Use additive schema changes, preserve the baseline production deployment, apply only reviewed migrations, verify hosted readback, deploy the exact passing commit, and exercise the canonical production application. No destructive cleanup or historical-row rewrite. Record final source, CI, deployment, migration, runtime and cleanup evidence in the release PR.
