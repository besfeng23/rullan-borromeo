# Client invitations and password recovery

## Supported authority

The attorney creates an invitation for one owned matter in one scope after conflict clearance. The approved email, issuer, case, expiration and secret verifier are fixed for that invitation. Only the verifier hash is stored. Retrying the same request is safe; reusing a request ID with different particulars is rejected. An accepted, revoked, expired or unavailable invitation cannot be redeemed again.

Acceptance requires a provider-verified account with the exact invited email. The operation binds the recipient to that matter and grants client membership only when no conflicting membership exists. Existing active roles and explicit client capabilities are preserved. Inactive memberships are not reactivated. Acceptance may complete at AAL1 as a bounded bootstrap that returns only scope and state. Private records still require provider-verified AAL2 and a current verified TOTP authenticator owned by the account. After MFA, a client can see only separately approved, recipient-bound release snapshots; invitation acceptance does not publish office records.

The application displays the invitation once with Copy and Open actions. It does not send a message automatically. The token travels in a URL fragment, is consumed and removed immediately by the portal, and is not stored in browser local storage. An existing account can accept with its current password without enabling email delivery.

## Provider verification

New-account activation and recovery use the provider's native email flow with PKCE. The proof exchange is bound to the exact configured portal origin and an encrypted host-only HttpOnly flow cookie. It produces a separate short-lived password proof, not an ordinary signed-in session. Recovery also checks the provider recovery authentication claim and current approved membership. A one-use database ticket is consumed before a password mutation.

If the verified email proof is at AAL1 and the account already has a verified authenticator, the callback presents that authenticator challenge before the password form. `auth.proof.mfa.verify` elevates only the same email-proof session using an already verified TOTP. It does not enroll or replace a factor, issue an ordinary portal cookie, extend the proof's original expiry, or consume the finish ticket. An incorrect code or premature password submission leaves the ticket unused. Once the proof is AAL2, the password operation consumes the ticket immediately before updating the provider password.

New passwords must be 12–72 characters and match the confirmation field. Existing sign-in password rules do not change. Normal password sign-in is required after choosing a password; an invitation is then atomically accepted before the account is routed to authenticator setup or challenge. Ordinary portal access is issued only after the MFA gate succeeds. A network failure after submitting a password can have an uncertain result. The interface clears the submitted passwords and directs the person to sign in with the chosen password or obtain fresh verification.

The database separates verified-account bootstrap from private-data permission. `finish_begin` and `finish_claim` retain fresh-email, identity, expiry, approved-membership/invitation and single-use checks at AAL1. They do not unlock records. Password recovery preserves existing authenticators; a recovered password alone cannot open the portal. A lost authenticator requires a separately authorized recovery process and is not silently removed by these flows. The [authenticator authority matrix](REQUIRED-AUTHENTICATOR.md) documents every exception.

The ordinary password sign-in after a successful password change creates a separate session, so an existing authenticator is challenged again before that session opens private records. A lost device cannot be replaced through the email-proof challenge. If initial enrollment instead reaches the provider's factor limit after interrupted setup attempts, the application pauses and directs the person to contact the practice; it does not delete factors or skip verification.

`CALIBUGAN_EMAIL_READY` defaults to false. Setting it to the exact string `true` is an operational assertion that all of the following have been checked for the dedicated Supabase project:

- A verified sender and an approved sending identity are configured with sufficient provider delivery capacity.
- The canonical portal return URL is authorized and email templates preserve the native PKCE flow.
- A specifically authorized recipient has received an activation and a recovery message, completed each flow in the intended browser, and successfully signed in afterward.

Source and mocked-provider tests do not establish these delivery facts. The current configuration investigation and any unresolved provider access are recorded in `OPERATIONS-RECOVERY.md`. Do not enable the flag merely because an email endpoint returns success.

## Installation and rollback

Apply `supabase/calibugan_client_onboarding.sql` after the existing portal office and explicit-client-access schema. It is additive and does not grant any personal account a role, change a password or send an email. The migration creates checked invitation, acceptance, proof and audit functions; anonymous execution is limited to secret-verifier preflight. Direct tables remain private. After the cumulative schema through public consultations, deploy the MFA-capable application and apply `supabase/calibugan_required_authenticator.sql`. Its separate verified-account helper keeps invitation/recovery bootstrap reachable while all private records require MFA.

The corresponding rollback under `supabase/rollback/` disables new onboarding/proof paths while preserving accepted memberships, records and audit history. Reverting source never restores a user's old password and must not claim to do so.

The mandatory-authenticator migration has a separate narrow rollback. It restores the prior database gate without deleting factors, accounts or records. Because that weakens the database requirement, it needs scoped release authority and coordination with the server's enforcement; it is not part of ordinary client password recovery.

Account details changes only the current provider user's display name and reads it back. The verified email, Auth subject, scope memberships and client capability remain authoritative and cannot be edited through profile metadata.
