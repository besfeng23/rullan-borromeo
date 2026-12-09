# Check the deployed portal before a hosted rehearsal

Run `node scripts/hosted-preflight.mjs --anonymous` from a trusted operator machine to check [the production portal](https://calibugan.vercel.app/api/client-portal). It sends a GET and four cookie-free reads for session state, email availability, the Review queue and the client view. It sends no invitations and performs no sign-in, file transfer or model call. It refuses redirects, cookies, cached responses and oversized bodies. It emits fixed classifications only. Exit 1 means at least one observation is missing, inconsistent or failed.

## Production observation on 9 December 2026

The anonymous run exited 1. The endpoint reported an anonymous RPC denial. Session state was signed out, the email switch was disabled, and the client read returned 401. The Review queue returned the portal's unknown-action error with HTTP 404. The current public endpoint did not recognize this operation. No authenticated check, user record or provider configuration was accessed by this test.

```json
{"comparison":"not_requested","health":"anonymous_rpc_denied","session":"signed_out","emailSwitch":"disabled","review":"operation_missing","client":"anonymous_denied","passed":false}
```

The health response alone cannot distinguish an invalid API key from a database privilege denial. A 401 alone cannot confirm MFA or private authorization. Do not use the anonymous report as a release receipt.

## Compare a particular deployment

Use a trusted deployment built from reviewed code. Independently read the project, deployment, immutable preview URL, Git identity and exact target database from the authorized control planes. Confirm the target is an isolated project with only approved rehearsal data. A different project reference by itself cannot establish this. Verify [Vercel system variables](https://vercel.com/docs/environment-variables/system-environment-variables) are available at runtime. A missing field, protected preview redirect or changed project prevents comparison. Keep deployment protection in place.

For the optional comparison, provision a unique random 32-byte key, encoded as unpadded base64url, from the authorized secret store into `CALIBUGAN_BINDING_KEY` on the trusted deployment and operator runner only. Use a different key for each environment. Never share it with an untrusted PR build, browser, database, scanner or test artifact. Do not reuse an application credential. Removing the setting disables proof generation without changing sign-in or existing records. The comparison has no privilege to read matters, issue sessions or operate the scanner.

Set `CALIBUGAN_EXPECTED_BINDING` on the runner to a JSON object with the following fields from the independent records. Avoid deriving expectations from the portal under test. Run `node scripts/hosted-preflight.mjs` without arguments. An absent or malformed expectation fails before any request.

| Field | Expected value |
| --- | --- |
| `project`, `repository` | Strings matching the [recorded project and repository](READINESS-20261209.md). Reconcile any move before using new identifiers. |
| `environment`, `host` | `preview` and the exact generated Vercel deployment hostname, or `production` and `calibugan.vercel.app`. Branch aliases are excluded. |
| `deployment`, `commit` | The deployment ID beginning with `dpl_` and the full 40-character lowercase Git commit. |
| `database` | The 20-character Supabase project reference. Production is pinned to the recorded reference. A preview sharing it cannot pass. |
| `matterReview`, `emailReady` | Booleans for the two application switches. |
| `documentGateway` | Boolean indicating structurally complete gateway credentials. Partial configuration cannot pass. |
| `assistance`, `publicResearch` | Boolean for the Review assistance switch and a separate string for the quotation tool, one of `off`, `review`, `live`. |

The runner signs the expectation, a fresh nonce and timestamp with HMAC-SHA-256. The portal independently reconstructs the fields and signs a distinct response only if all fields match and the existing RPC check observes an HTTP 401 or 403 with SQLSTATE 42501. Ordinary requests, mismatches and incomplete configuration receive no proof. Request and response signatures expire after 60 seconds. A replay of the same challenge inside that interval can only repeat the read-only comparison. Another run uses a new nonce. Do not log diagnostic headers.

A match shows agreement with the responding server's runtime configuration. A holder of the operator key could forge a comparison, so retain independent provider evidence for source and deployment identity. The runner makes no credentialed machine request. Matching switches cannot demonstrate model approval, delivery, current database functions, actual gateway login, queue health, storage permissions or a working session.

## Remaining operational evidence

Keep the deployment identity and separately captured, access-controlled evidence together. Complete [scanner and migration checks](DOCUMENT-OPERATIONS.md), including the private worker snapshot and exact-byte readback. Follow [hosted acceptance](CLIENT-PILOT-ACCEPTANCE.md), [recovery](REVIEW-RECOVERY.md) and [email readiness](EMAIL-READINESS.md). Retain the prior deployment and verified backup. If a check fails, preserve the original bytes, audit and scan gates while investigating. This utility changes no switches or provider data and cannot authorize a rollout.
