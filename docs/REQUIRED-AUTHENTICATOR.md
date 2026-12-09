# Required authenticator access

## Policy and scope

The owner requested an authenticator for every Calibugan user on their next login. The policy applies to clients, Live attorneys, and Review operators in the dedicated Calibugan project. A password or email recovery proof alone must not authorize private workspace data.

`supabase/calibugan_required_authenticator.sql` makes the database requirement explicit:

1. The authenticated principal is a verified, non-anonymous account that is neither deleted nor currently banned.
2. The provider-verified access token has `aal=aal2`.
3. The same account currently owns at least one `auth.mfa_factors` row with `factor_type='totp'` and `status='verified'`.
4. The existing role, membership, scope, recipient, ownership, matter-stage, approval, and revocation checks still succeed for the requested action.

The gate reads factor ownership/type/status only. It never reads authenticator secrets, QR material, or recovery codes. A pending factor, a verified phone factor alone, another user's factor, or a stale AAL2 session after removal of the last verified TOTP does not satisfy the requirement. The provider verifies the token and the MFA challenge; the application must not infer assurance from browser input.

This is an enforcement change, not a forced factor reset. Existing factors, accounts, sessions, memberships, roles, client access flags, cases, documents, and releases are retained. Existing AAL1 sessions lose private access on their next protected request after database activation; they are not grandfathered until token expiry. Enrollment is completed by each person using their own authenticator.

## Verified-account bootstrap

The new `calibugan_portal.verified_account()` preserves the former verified-account identity check at AAL1 or AAL2. It is not a private-data permission. The strengthened `calibugan_portal.mfa()` is the shared business-data gate.

The only authenticated application bootstrap paths that remain available before MFA are:

| Path | Minimum proof | Permitted result or change | Boundary retained |
|---|---|---|---|
| `calibugan_portal_enrolled()` → `is_member()` | Verified own account | One boolean stating whether this account has an active Calibugan membership | No membership rows, display names, role/scope list, other-user lookup, or data access |
| Provider authenticator enrollment/challenge/verification | Provider-authenticated own account | The caller's own authenticator ceremony | Server and provider validate ownership; no private workspace payload is returned |
| `auth.proof.mfa.verify` | Valid sealed email proof and an already verified own TOTP | Elevate only that same provider proof session; return a sealed proof cookie and password-form state | No enrollment, factor replacement, ordinary portal cookie, private data, proof-lifetime extension, or finish-ticket consumption |
| `finish_begin()` | Verified own account plus fresh, correct email authentication method | Short-lived finish verifier bound to this identity and recovery or invitation | Existing fresh-email window, approved membership/invitation, quota and expiry checks |
| `finish_claim()` | Verified own account plus exact unused finish verifier | Mark the bound finish verifier used | Identity binding, expiry, current membership/invitation validity, one-use check |
| `invitation_accept()` | Verified own email, exact valid invitation, explicit consent | Only the pre-approved recipient membership and matter binding; response contains `scope` and `state` | Existing memberships are not replaced or reactivated; Live attorney client access is not inferred; no case title, parties, notes, files or releases returned |

Invitation acceptance uses an explicit own-recipient role check because the normal `can_receive()` also requires MFA. That narrow check accepts an active client, a Review operator in Review, or a Live attorney whose existing `client_access` flag is true. It does not grant attorney or Review-operator roles. After acceptance, password completion, or recovery, the ordinary authentication state must still return the MFA enrollment/challenge state until the full gate succeeds. A password reset must not remove an existing authenticator.

For a recovery or invitation email proof at AAL1 with an existing verified factor, the server requires an existing TOTP challenge before changing the password. The callback creates the bounded proof and clears the ordinary portal cookie. `auth.proof.mfa.verify` accepts only an already verified TOTP belonging to that proof's identity, verifies the provider's same-actor/same-session AAL2 result, and replaces only the encrypted proof cookie. The nonce and original expiry remain unchanged. Wrong codes or an attempt to submit a new password before this step do not consume the finish ticket or attempt a password update.

After proof MFA, the password operation consumes the one-use ticket immediately before the provider update, then performs a separate password sign-in. That new sign-in must satisfy its own ordinary MFA gate; the elevated email proof cannot be used as a portal session. Cancellation clears the application flow/proof/session cookies and attempts to revoke the proof's provider session. Provider failures do not turn the proof into ordinary access.

`verified_account()`, `mfa()`, and `is_member()` use `SECURITY DEFINER` with the fixed search path `pg_catalog,pg_temp`, fully qualified data references, and `auth.uid()` binding. Anonymous execution is revoked. Existing onboarding functions retain their fixed search paths and explicit identity and invitation checks.

## Interrupted setup, factor limits and lost authenticators

The QR code and setup key are returned only by a successful fresh enrollment response and are not recovered from cookies or browser storage. An uncertain enrollment is reconciled against the account's current provider factors. If that sign-in session already has a pending setup, refreshing does not create another factor. A person who no longer has its QR code must explicitly choose **Start again**; the server binds that restart to the current pending factor and session.

The application does not delete factors to make room or replace an existing verified authenticator from a password-only session. The provider may clean up unverified setup attempts when verification succeeds. If the provider refuses enrollment because its factor limit is reached, setup pauses, the page directs the person to contact the practice, and no fallback grants access. This limit is a provider configuration, so the application does not promise a fixed number of permitted attempts.

A person who has lost every verified authenticator cannot use password recovery or email-proof MFA to enroll a replacement. Those flows require an existing verified TOTP whenever the account already has MFA. They must cancel/sign out and obtain separately authorized account recovery from the practice. No recovery-code, factor-removal, or administrator recovery endpoint is exposed by this portal. An account whose only verified factor uses an unsupported method also receives an unavailable response for proof MFA rather than a weaker fallback.

## Actor and resource authority matrix

In this table, **MFA** means all three identity/AAL2/current-TOTP requirements above. Authentication strength does not replace authorization.

| Actor and condition | Resource/action | Result |
|---|---|---|
| Anonymous visitor | Public consultation submission with the server's bounded capability | Minimal receipt only; server validation, anti-spam, rate and replay controls remain in force |
| Anonymous invitation recipient with exact verifier and address | Invitation availability check | Only scope and expiry; no private record projection |
| Verified AAL1 account | Own approval and bounded onboarding bootstrap | Allowed as described above |
| Verified AAL1 account, including attorney or Review operator with an existing factor | Membership rows, office/client projections, documents, searches, mutations, backups, invitation administration or private inquiry inbox | Denied or empty according to the existing endpoint contract |
| Account with AAL2 but no current verified own TOTP | Every private business path | Denied or empty; enrollment/challenge remains required |
| Active Live attorney with MFA | Own Live matters and authorized office actions | Allowed within owner/scope and workflow checks |
| Active Review operator with MFA | Own Review matters and authorized office actions | Allowed within owner/scope and workflow checks |
| Active client with MFA | Own explicitly approved, non-revoked releases and released documents | Allowed; private attorney data and other recipients remain excluded |
| Live attorney with MFA and explicit `client_access` | Their own client projection | Same recipient restriction; no shared-firm access |
| Wrong owner, scope or role; inactive membership; unverified, deleted, anonymous or banned account | Any protected data or mutation | Denied irrespective of MFA |
| Trusted provider/database administrator | Schema administration and governed recovery | Privileged administrative boundary, separate from customer/staff sessions; no new bypass endpoint is introduced |

## Database surface inventory

A read-only inspection of the dedicated hosted project `upvrrdllwmcrpugwwibi` on 2026-12-09 found **3 verified active accounts and 0 MFA factor rows**. Only aggregate factor counts were read. No factors were created for production users.

Before this migration, the hosted application contained **72 functions**, including **42 security-definer functions**; 61 functions were executable by `authenticated`. The migration adds one own-identity boolean helper and changes five existing helpers. The cumulative database tests explicitly classify all **62 authenticated-callable functions** after migration: **49 business boundaries** and **13 identity/onboarding/public-capability entries**. A new unclassified function fails the inventory test.

### Business functions

| Surface | Functions and enforcement |
|---|---|
| Identity and role projection | `calibugan_portal_access` reads `memberships` through `membership_self` RLS. `can_author`, `can_receive`, and `recipients` depend on `mfa()` plus existing role/scope rules. |
| Client and author releases | `calibugan_portal_client`, `calibugan_portal_author`, `publish_checked`, `publish_file`, `revoke_checked` and their public wrappers enforce the role gates and release RLS. |
| Office and matter operations | `office_data`, `office_change`, `case_detail`, `resources`, `search_cases`, `export_matter` and their public wrappers reach `can_author`; owner and scope checks remain in place. |
| Private files, chunks and uploads | `file_read`, `file_part`, `upload_begin`, `upload_part`, `upload_complete`, `upload_cancel`, `resource_change` and public wrappers require the author gate. The recipient branch of `file_part` and `read_document` require the recipient gate and active release. |
| Invitations administered by attorneys | `invitation_create`, `invitation_list`, `invitation_revoke` and public wrappers require `can_author`. The bounded recipient bootstrap is the separate exception described above. |
| Private consultation inbox | `calibugan_portal_inquiries` and `calibugan_portal_inquiry_action` require `can_author`, owner and scope. Public consultation submission does not authorize reading its stored inquiry. |

Eleven internal helpers remain non-executable by `anon` and `authenticated`: `case_detail_inline`, `document_listing`, `document_upload_state`, `document_uploads_enabled`, `document_usage`, `expire_document_uploads`, `file_descriptor`, `invitation_valid`, `log_release`, `resource_change_inline`, and `resources_inline`. Their existing privileged callers retain authorization gates. The new migration grants no access to these helpers.

### Direct tables, views, Storage and Realtime

All **17** hosted tables in `calibugan_portal` had RLS enabled: `memberships`, `releases`, `audit_events`, `office_cases`, `office_work`, `office_entries`, `office_events`, `office_files`, `office_google_refs`, `document_uploads`, `document_parts`, `client_invitations`, `client_invitation_events`, `onboarding_finishes`, `public_inquiry_settings`, `public_inquiries`, and `public_inquiry_rate_events`.

Only `memberships` and `releases` grant authenticated direct SELECT, and both policies depend on `mfa()`. Every other table denies direct authenticated reads. No table or column grants authenticated INSERT or UPDATE, and no table grants authenticated DELETE. Existing release write policies do not create a direct-write bypass because write privileges were revoked. Anonymous callers have no private-schema USAGE or table reads.

The same inspection found no Storage buckets, no private views, no views or outside functions referencing the private schema, no other public RPCs, and no private tables in a Realtime publication. Documents are stored behind the private database RPCs rather than a second Storage URL path. These are inspected deployment facts, not guarantees against future schema additions.

`anon` and `authenticated` are not superusers and do not bypass RLS. Supabase's administrative `service_role` has `BYPASSRLS`; it is a trusted provider-management boundary and must not become a browser or ordinary portal credential. This migration does not modify provider privileges or introduce a service-role application requirement.

## Migration and activation order

The checkout follows flat named SQL files; the Supabase CLI was unavailable during preparation. The additive filename is `supabase/calibugan_required_authenticator.sql`. Apply through the migration mechanism using the stable name `calibugan_required_authenticator`; let that mechanism assign the actual ledger version. Do not invent a timestamp or rewrite a historical migration.

Dependencies are the cumulative Calibugan schema through `calibugan_public_inquiries`, including the password-only account gate, explicit Live client access, client onboarding, chunked documents and matter-recovery export. The hosted inventory matched these dependencies before preparation.

1. Verify the exact source revision and passing source/database/browser checks. Confirm provider TOTP enrollment and verification configuration and that the new server/portal handles both enrollment and challenge without returning private data at AAL1.
2. Deploy the MFA-capable application first. Its own gate must enforce MFA even while the former database helper is present, so users can reach setup without a UI deadlock.
3. Capture safe baseline counts/fingerprints and function/grant definitions. Apply the additive database migration in its transaction. It contains no Auth, factor, membership or business-record DML.
4. Read back the helper definitions and grants; verify unchanged user, membership, factor and business data. An existing AAL1 session must receive the enrollment/challenge state and no private data. A direct AAL1 RPC/RLS read must remain empty or denied.
5. Let each real user complete their own authenticator ceremony. A positive production AAL2 journey is verified only after that user's actual enrollment/challenge succeeds. Do not create a substitute authenticator or capture a user's QR/secret to manufacture this proof.

The database policy takes effect immediately. An obsolete application deployment may no longer load private data, but it must not be used as the readiness proof for the new enrollment experience. Tests with synthetic JWT claims in isolated PostgreSQL validate policy behavior; they are not proof that a real provider-issued AAL2 token or authenticator ceremony occurred.

## Verification and rollback

Run `node --test test/required-authenticator-db.test.mjs`. The cumulative test suite verifies preservation, factor-state denial, all authenticated-callable boundaries, direct grants/RLS, AAL2 ownership and recipient behavior, private originals and chunks, export, invitation role preservation, fresh-email recovery, single-use proofs, public inquiry separation, and rollback/re-enforcement. Synthetic factor fixtures contain only identifiers, factor type and status; no authenticator secrets are needed.

The narrow rollback is `supabase/rollback/calibugan_required_authenticator.sql`. It restores the prior verified AAL1/AAL2 database business gate only. It retains the new verified-account helper, tighter own-membership bootstrap and every real authenticator. It does not delete factors, reset users, alter roles, revoke sessions, or touch records.

Rollback weakens the database authentication requirement and therefore needs explicit scoped release authority, coordinated with the server policy. Rolling back the database alone does not remove the server's MFA gate. The additive migration can be reapplied to restore enforcement after this narrow rollback; both directions are tested without changing stored factors or business data.
