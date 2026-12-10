# First attorney and client pilot acceptance

Date: 9 December 2026. Scope: the isolated client-readiness candidate described in `CLIENT-READINESS-DELIVERY.md`.

## Evidence boundary

No human attorney/client pilot, provider email delivery, production scanner activation or hosted deployment acceptance was performed for this UI integration. The browser scenario uses fictional records and intercepted application responses. Its client has only the `client` role, and its fixture rejects attorney operations; these fixture denials do not independently prove hosted authorization.

The browser runs the actual built interface and actual browser upload/download and encrypted recovery code. Its clean transition and Auth responses are deliberately supplied by the fixture. Database predicates, storage behavior, worker evidence and the actual production candidate require their separate release evidence. The candidate now includes the exact reconciled MFA baseline from production commit `df6f40ef541768935a04d0749473a07711f229a6`, tree `4dfeba07000e356ceb9914e97fca7517d324f56c`; this combined candidate has not thereby become a deployed release.

## Implemented behavior to observe

| Step | Expected attorney/client experience | Verification boundary |
| --- | --- | --- |
| Complete the authenticator challenge | Both attorney and client remain outside the private workspace after password sign-in. Their existing challenge screen opens private records only after verification. | Actual reconciled UI with intercepted Auth responses; SQL separately tests current verified TOTP and human AAL2. |
| Save an original | The transfer completes. The document remains visible with its filename, size and matter. A pending security check is distinct from a ready download. | Browser transport, listing and final status. |
| Security check pending | Download and release choices are disabled, with useful refresh guidance. The screen does not wait indefinitely for the scanner. | Presentation hint; the server must independently deny every protected request. |
| Security check blocked, failed, unknown or expired | Metadata remains visible. No download, sharing or partial recovery copy is offered. No scanner/provider internals appear in client copy. | UI tests exercise explicit unavailable and unknown statuses; database and worker tests establish their authoritative meaning. |
| Security check passes | Refresh enables the exact available original. It stays private until an attorney separately approves a release. | The browser fixture supplies this transition; a real deployed scanner must prove it before activation. |
| Explicit client release | An engaged matter and its bound recipient are selected; the attorney chooses one available immutable file and confirms approval. | Browser form behavior and fixture transition; database release predicates require separate proof. |
| Client-only access | A separate client session completes its authenticator challenge and sees the released record and exact original, without the attorney matter narrative or office navigation. | Intercepted sign-in, MFA and API fixture, not real Auth/email evidence. |
| A released original needs a new check | A stale request is rejected. After refresh, the same release metadata remains visible with its download disabled. | Browser error handling and refreshed availability. |
| Revoke a release | A stale client download fails. Refresh removes the revoked release. A previously downloaded copy cannot be recalled. | Browser fixture; current database permission checks must also be tested per chunk. |
| Download a complete recovery copy | An unavailable original rejects the entire operation with an explicit no-partial-copy message. An eligible copy decrypts into every exact original and complete v1 metadata. | Real local encryption, checksums and v1 reader; availability remains server-authorized. |
| Verify a recovery copy | The isolated verifier compares records and original hashes. It creates no active membership/release and restores no scanner authority. | Actual in-memory PostgreSQL restoration, never a hosted import. |

## Local checks

The focused test `test/document-quarantine-ui.test.mjs` covers explicit status/capability denial, unknown values, escaped metadata, disabled options, new and resumed upload completion, blocked byte paths, per-part denial, all-or-nothing recovery, and unchanged encrypted v1 transport. It uses synthetic documents only.

Existing transfer, backup, office rendering and PostgreSQL recovery tests remain part of the regression check. The original 25 MiB maximum and 1 MiB chunks are unchanged. `storage: "chunks"` in a recovery archive describes its transport representation; it does not restore a storage locator or certify the original as clean for later hosted use.

Observed focused regression result on 9 December, before MFA source reconciliation: **32 tests passed, zero failed or skipped**, across `document-quarantine-ui`, `portal-transfer`, `portal-backup`, `portal-office-ui` and `portal-recovery-db`. The last suite exercises actual PostgreSQL behavior in PGlite and isolated reconstruction; it is not a hosted provider test. Source syntax and whitespace checks also passed. The combined candidate's full-suite results belong in the delivery record; the integration and browser results below were rerun after reconciliation.

`test/private-documents-integration.test.mjs` adds a separate cross-component boundary check. It invokes the actual gateway, Storage adapter, scanner repository and worker against named PostgreSQL RPC arguments and real authenticated-role RLS checks. The simulated Storage HTTP layer stores bytes in memory and reads/writes metadata through those policies. It proves quarantine, worker-bound evidence, explicit release, client-only exact-byte download and SQL revocation during an in-flight range fetch. Its default ClamD adapter is deterministic test injection; setting `CALIBUGAN_TEST_CLAMD_PORT` selects the real loopback ClamD driver without relaxing freshness checks. Neither mode is hosted Supabase acceptance.

Observed default-mode integration result after MFA reconciliation: **one test passed, zero failed or skipped**. The cumulative baseline includes the client-onboarding and required-authenticator migrations before the object, scan-worker and capacity migrations, in that order. Human sessions use AAL2 with current verified TOTP metadata; dedicated gateway/scanner users remain ordinary AAL1, with neither factors nor practice memberships. An owner at AAL1 cannot begin an upload despite a cached attorney membership. A client at AAL1, or at AAL2 after their factor becomes unverified, receives neither its release projection nor document bytes; those document denials occur before Storage I/O. The test also covers private-bucket and usable-machine-principal activation checks. The attorney can still retrieve the original after the client release is revoked. This result uses the deterministic scanner adapter and does not certify a deployed antivirus service.

The dedicated browser harness is `scripts/document-quarantine-ui-browser.mjs`. It serves the built candidate on a temporary loopback port by default, blocks external requests, and runs at 320, 390 and 1440 CSS pixels. A successful run writes its exact observations and screenshots under `screenshots/document-quarantine/`. The report explicitly separates synthetic browser evidence from hosted/provider proof.

Observed local browser result after MFA reconciliation on 9 December at 16:48 Asia/Manila (`2026-12-09T08:48:04.755Z`): **passed in WebKit at 320, 390 and 1440 CSS pixels, with 27 screenshots**. Both human actors completed the preserved authenticator challenge at each width; the UI requested no private data before verification, and deliberate AAL1 requests were rejected by the fixture. Each width then completed pending upload, disabled download/release, rejected complete recovery, the synthetic clean transition, explicit recipient release, separate client-only sign-in, byte-identical client download, expired-check rejection and disabled client download, revocation, and full encrypted v1 recovery. No external API request, browser error, private browser storage or partial download was observed by the harness. The synthetic original is 2,097,209 bytes transferred in three bounded parts.

The reconciled 320-pixel attorney challenge, desktop client challenge and 390-pixel client-recheck screenshots were visually inspected. Earlier inspection also covered desktop pending-original and 320-pixel release-form screens. A real WebKit selected-option overflow was corrected with paint containment scoped to `#publish-form select`; native controls and their existing appearance remain in place. Product MFA, sign-in and session code were preserved during the harness update. These observations apply to the built local candidate, not a production deployment.

To reproduce with an installed WebKit runtime:

```sh
npm run build
CALIBUGAN_QA_BROWSER=webkit node scripts/document-quarantine-ui-browser.mjs
```

The default Chromium mode accepts `CALIBUGAN_CHROMIUM` for a real executable. A shell wrapper whose browser binary is absent does not count as a browser run. `CALIBUGAN_QA_OUTPUT` can select an evidence directory; `CALIBUGAN_QA_ORIGIN` can select an already running loopback build.

## Pilot observation record — pending

All rows below remain **not performed** until an actual authorized session records the observation. Use synthetic files initially. Do not invite a real client merely to fill this checklist.

| Observer/session | Acceptance observation to record | Current result |
| --- | --- | --- |
| Attorney on their ordinary device | Sign in with the reconciled authenticator requirement, find the intended matter, save a private original, understand pending/blocked status, and refresh after the deployed scanner completes. | Not performed. |
| Attorney | Confirm the right client account; approve the exact clean original; verify private notes, draft fees and unrelated files are absent from the client release. | Not performed. |
| Client using only their own account | Complete the permitted invitation/sign-in flow, read the released update, download the original, and find support/recovery guidance without attorney navigation. | Not performed; outside-client email delivery is still an operational dependency. |
| Attorney and client | Revoke the release while the client page is stale; confirm no subsequent protected request returns bytes. | Not performed. |
| Attorney responsible for recovery | Download one complete encrypted recovery copy, store its passphrase separately, and verify it in the isolated reader with no active access restored. | Not performed. |

Record the actual candidate commit/deployment, device/browser, account roles, synthetic matter/file identity, observed time, expected result, actual result and retained sanitized evidence. Never record passwords, invitation tokens, original document content or provider credentials in this checklist.

## Required before broader use

- Retain the reconciled production MFA baseline and verify exact candidate ancestry, CI and deployment; the local combined browser result does not prove hosted authorization.
- Prove current email delivery and recovery for the intended recipient population while respecting the owner's sender constraint.
- Verify private scanner host identity, exact-byte clean and harmless malware-test behavior, evidence currency, outage handling and monitored lease recovery.
- Apply copy-first legacy migration with checksum and release parity; retain originals and preserve the clean gate through rollback.
- Complete the actual attorney/client observation above. Record failures as remaining work rather than relabeling synthetic evidence as a real pilot.

The quarantine capability remains subject to its disabled-by-default activation and deployment gates in the delivery record.
