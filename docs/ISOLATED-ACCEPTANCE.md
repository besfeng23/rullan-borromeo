# Isolated order and client journeys

10 December 2026, Manila. The application called real services on the same machine with disposable identities and fictional orders. The runner invoked the portal service through its request and cookie interface. These checks exclude hosted routing, real mail delivery, a live model and human legal assessment.

## Why this change matters

A signed-out account could replay its unexpired access token against the database API and read a matter in the isolated installation. The original test returned HTTP 200. After the patch the same operation returned 403, a new session required MFA and another independently verified session kept working. There was no attempt to replay a real user's token.

The database now requires a current account-bound [Auth session](https://supabase.com/docs/guides/auth/sessions) and matching assurance. A second-factor session requires its own current verified TOTP factor. A private transfer lease also requires the originating session. No foreign key blocks Auth cleanup. If the provider cannot confirm remote sign-out, the browser clears the local view and warns the user. A locally cleared cookie cannot prove remote revocation.

## Observed service checks

| Operation | Evidence and limits |
| --- | --- |
| Installation | PostgreSQL 17.12, GoTrue 2.199.0, PostgREST 16.7, Storage API 1.106.5. The staged commands were locked before explicit local activation. Anonymous RPC access failed with HTTP 401 and SQLSTATE 42501. |
| Sign-in | Fictional Review operator, assignee and client used password and TOTP. Password-only access, wrong roles, cross-workspace access and an unauthorized export failed. Separate scanner and gateway sign-ins used their own identities. |
| Two orders | Private originals remained in quarantine until real ClamAV scans. Exact bytes were read back. A comparison preview ran under current authorization. Provider disclosure was denied without approval. An accepted correction, idempotent retry, stale decision denial, assignment, completion report and counsel confirmation were checked. |
| Client boundary | A separate release made only the intended information available to the recipient. The second order displaced the earlier update. A second MFA session saw both changes. Previously downloaded copies remain outside the application's control. |
| Recovery and suspension | Encrypted export was checked against the originals. An isolated in-memory restore carried no active releases or permissions. Locking commands and pausing uploads preserved history, recovery and scan-gated reads. See [upgrade evidence](ASSISTANCE-RECOVERY.md). |
| Account recovery | A second disposable installation exercised the invitation, PKCE verification, wrong recipient, password choice, TOTP, client-only view, password recovery with the existing factor, replay denial and old-session loss. All messages terminated in a local mailbox. |
| Antivirus | ClamAV 1.4.7 with verified definitions 28206 processed clean documents. Separate daemon checks covered a harmless EICAR test and an encrypted PDF. Continuous hosted operation and queue recovery remain open. |
| UI | Chromium and WebKit each passed 22 scripted session cases including interruption and unconfirmed remote sign-out. The browser cases used simulated portal replies, separately from the service tests. |

## Repeating the service checks

Use an empty, disposable, isolated test network with outbound mail disabled. Provision a new cluster for **each** command. Use test-only signing material, local identities and private temporary directories. Never use production keys, a tunnel, a company mailbox or a populated cluster.

- Bind PostgreSQL, GoTrue, PostgREST, SMTP sink, Storage API and ClamD respectively to the IPv4 loopback address on ports 54709 through 54714. Run Auth and Storage provider migrations with standard Supabase roles, claim helpers and grants. Use local filesystem Storage. Use the same ephemeral JWT signing secret in these local services. Enable email confirmation, TOTP and PKCE. Set the site origin to `http://127.0.0.1:19180` and Auth's external URL and issuer to that origin plus `/auth/v1`. The application runner handles the local API prefix on port 19180.
- Set `QA_CLUSTER` to the actual PostgreSQL data directory ending in `/rehearsal.<random>/db`. Set `QA_MAILBOX` and `QA_STORAGE` to sibling directories named `mail` and `storage`. The local SMTP sink is `python3 scripts/isolated/mailbox.py`. It only accepts fictional recipients. Protect and destroy its temporary verification material with the disposable test environment.
- Set `CALIBUGAN_REHEARSAL_CONFIG` to a private temporary JSON file with the local `pgUrl` for user postgres and database postgres and an `anonKey` test token for role anon. The setup checks the server's data directory, address, absence of the application schema, empty Auth population and empty bucket list before installing SQL. Setup access is for migrations and fictional fixtures. User operations go through normal signed sessions.
- Run `node scripts/isolated/orders.mjs` with a current daemon. On a separate fresh stack run `node scripts/isolated/onboarding.mjs`. Keep provider logs private. Retain only sanitized outcomes. Stop all processes and discard test credentials and temporary data when finished.

## Release boundary

Before deployment, verify the [application and project binding](hosted-binding.md), backup and rollback path. Rehearse the exact changes with the hosted Auth schema and check existing account, file and release parity. Keep new processing disabled while checking permissions, scanner health, outage recovery and private storage. For suspension, lock Review commands, stop new uploads and disable assistance. Preserve session enforcement, scan-gated reads, audit history and recovery. A successful build, dashboard status or local check cannot authorize hosted activation.

## Independent synthetic challenge

An independent evaluator froze [eight new excerpts and record labels](../evaluation/clerk/labels.json) before the first run. The label file SHA-256 was `6a9b1dbf341eec681af700007cb9efd64da4848adbb7e3670fdd2a78efa81aee`. Each order was assessed once, with a brief and a mix of dates, tasks, drafts and released statements. There were no explicit dependency links. The second media order used a prepared intermediate state. This exercise tested text comparison only. See the separate service check for persistence and supersession.

| Observation | Relevant records flagged | Missed | Unrelated flags | Orders with no flags | Evidence pairs missing a literal passage | Exceptions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [First encounter at 08981c6](../evaluation/clerk/result.json) | 6 of 22 | 16 | 2 of 8 | 5 of 8 | 0 of 8 | 0 |
| [After repairs on the same material](../evaluation/clerk/replay.json) | 22 of 22 | 0 | 0 of 8 | 0 of 8 | 0 of 22 | 0 |

Both versions withheld the unreadable replacement date. The [initial assessment](../evaluation/clerk/assessment.json) found that two literal pairs were unrelated to the change. The repair compares the stated financial purpose, distinguishes party substitution from signing authority, keeps multiple instructions visible, and treats conditional permission and incomplete logistics as uncertain. Counsel must check the entire document. A shared phrase can still be incidental, and an entirely different way of expressing the same duty can be missed.

Use `node evaluation/clerk/run.mjs` from the repository root. The result records elapsed detector time, excluding setup, plus per-order evidence. The first run would have required identifying 16 missed records and dismissing two extra suggestions. Human correction effort and legal accuracy remain unmeasured. The run made zero provider calls and incurred no model charges. The cases are now regression examples. No holdout performance or advantage over another product can be inferred from the replay.

The separate official retrieval check on 10 December Manila matched all 62 selected sections or extracts from seven Supreme Court E-Library pages. The seven [research questions](MATTER-RESEARCH.md) returned 19 anchored passages. The local application fixture rejected changes to quoted text and saved a private draft. Applicability, subsequent developments and any proposed legal conclusion remain with counsel.

## Independent review follow-up

A second reviewer challenged the repaired detector at `b6d67b3` with a negated revision, contested permission and a different appraisal budget for the same sum. Two tests reproduced the errors before the correction. The date and direction checks now abstain on contested wording, including a negation split across printed lines. A conflicting expense description blocks the secondary amount match. The additional [negative tests](../test/direction-context.test.mjs) use examples outside the eight-order set. The replay above was refreshed after these changes. This targeted review does not replace independent release review.
