# Calibugan authenticated practice and client records

## Current installation and routes

Calibugan uses the dedicated Supabase project `upvrrdllwmcrpugwwibi` and the Mbanatao Vercel project serving `calibugan.vercel.app`. Earlier shared-project installation notes describe historical checkpoints, not this deployment binding. Current migration, account-grant and production verification receipts belong to the reviewed release PR.

The authenticated attorney desk is `/portal.html#office`; client records are `/portal.html#client`; release management is `/portal.html#manage`. Legacy hosted office hashes redirect into the authenticated portal. Both portal modes use the same authenticated server and persisted private database. They do not use a browser-local database or a synthetic fallback.

The separate reference workspace at `/?workspace=reference#today` remains fictional. Its local records are never silently uploaded into authenticated practice records.

## Identity and scopes

The private `calibugan_portal` schema binds each request to an individual verified Supabase Auth subject and an explicit active scope membership. Private records require a provider-verified AAL2 session and a current verified TOTP authenticator owned by that account. The `mfa()` gate also checks that the account is confirmed, non-anonymous, not deleted and not banned. Password-only AAL1 sessions can reach the limited authenticator and onboarding bootstrap, but cannot load private records. Existing authenticator factors, account permissions and passwords are preserved. See [Required authenticator access](REQUIRED-AUTHENTICATOR.md) for the authority matrix and direct-API inventory.

Review scope is for fictional records. A review operator can exercise the office and its own recipient view in review scope. Live scope uses approved attorney and client memberships. The additive [explicit live client access](LIVE-CLIENT-ACCESS.md) model permits an explicitly granted live attorney to use its own client projection through `client_access=true`. That capability does not create shared staff access or grant an ordinary client office authority. Applying the source migration alone grants no account access; installation grants are separately bound to approved existing identities.

After MFA, the access RPC returns only the caller's active memberships. Before MFA, the separate enrolled RPC returns only the caller's own approval boolean; membership names, roles and scopes remain hidden. Account details can update the caller's display name through the identity provider; verified email and privileges are not editable through that form. Scope selection is constrained to returned memberships. Switching scope clears selected matter and client-record state before loading the new scope.

## Client invitations and account recovery

An attorney may create a recipient-email-bound invitation for an owned, conflict-cleared or engaged matter without a bound recipient. The invitation expires, can be revoked while pending, and can be accepted once. Acceptance requires the exact verified email and explicit consent, grants only client access, and preserves existing roles. An inactive membership is never silently reactivated. Creating an invitation does not send it automatically.

An existing verified account can accept an invitation using its own password. Acceptance establishes only the approved recipient binding; the user must complete authenticator setup or a challenge before receiving private records. Creating a new account or recovering a password uses Supabase email verification and PKCE with separate protected flow cookies. An account with an existing verified authenticator must challenge it within the email-proof session before changing its password. That step preserves the proof's expiry and unused finish ticket and issues no ordinary portal session. Password completion does not remove an authenticator or bypass the ordinary MFA gate. `CALIBUGAN_EMAIL_READY=true` must be set only after the sender, return URL and actual delivery have been verified. Until then, those email forms explain that delivery is not active; normal sign-in and existing-account invitation acceptance remain available. See [client access and recovery](CLIENT-ONBOARDING.md).

## Private practice workflow

The authenticated office supports prospect intake before a client account is bound, separate conflict and engagement decisions, matter registers, approved recipient binding, source-backed docket proposals, date confirmation/revision/completion, internal notes and drafts, fee/expense records and explicit client releases.

Every office query and mutation remains bound to the authenticated owner and selected scope. A live release requires an engaged matter, a matching authorized recipient and explicit approval. Confirmed-date releases reference a confirmed docket item; date revision revokes earlier snapshots transactionally. Request IDs protect exact retries. Direct table writes cannot bypass the checked release functions.

Clients receive only their own active approved release snapshots. Internal notes, drafts, matter administration and unapproved resources are excluded. A dual-access attorney may receive another attorney's approved snapshot without gaining access to that attorney's underlying office records. Release revocation and current membership/capability checks apply to future reads and downloads.

## Documents and external references

The matter resource register stores immutable PDF, PNG and JPEG originals under the existing matter owner and scope. New transfers accept up to 25 MiB per file in 1 MiB parts, with 100 MiB per owner across both scopes and 250 MiB shared across the installation. Reservations count toward capacity; unfinished reservations expire after 24 hours. Legacy inline originals retain their exact bytes. Signature and whole-file hash checks validate format and integrity; they are not malware scanning. Files download rather than render inline. Text-document snapshots are also supported. See [private document transfers](PRIVATE-DOCUMENT-TRANSFERS.md) for limits and recovery behavior.

A file appears in a client view only after a separate, explicitly approved, recipient-bound release. The document endpoint checks the current release and recipient permission on every part request. Revocation stops subsequent parts and future downloads but cannot recall copies already downloaded.

Google Workspace references are canonicalized and saved under a matter. They do not change Google ACLs, synchronize accounts or automatically send material to clients. Native Google links remain available; Google OAuth and cross-service synchronization are unconfigured.

Search covers the authorized owner's persisted cases, including cases beyond the default register limit. Matter detail loads the selected owned case separately. Conflict search supplies candidates for human review and does not itself clear a conflict. Activity and ledger totals remain bounded projections.

## Public and integration boundaries

The public consultation form stores bounded requests in the designated attorney's private inquiry inbox. It returns a minimal receipt without creating a client account, appointment, engagement or release. The attorney must complete MFA and explicitly review a request before importing it into conflict review. The public server capability does not grant access to the inbox. See [Public consultations](PUBLIC-CONSULTATIONS.md).

Real payment collection, Google account synchronization and automatic import of old local reference records are not activated by the portal capability change.

## Sessions and configuration

Vercel uses `CALIBUGAN_AUTH_URL`, `CALIBUGAN_AUTH_KEY` (publishable key) and `CALIBUGAN_SESSION_KEY` (session encryption key), plus the optional verified-readiness flag `CALIBUGAN_EMAIL_READY`. No service-role key or GitHub PAT is required by the application. Private sessions and verification proofs use encrypted, HttpOnly, Secure, SameSite cookies bound to an exact allowed origin; user identity is checked with the provider. Password changes require a fresh provider verification and a one-use database proof. A lost completion response prompts sign-in or fresh verification instead of an automatic password retry.

Scope memberships, recipient approval and owner checks apply independently of authentication. The optional live client capability does not weaken password, MFA, session, hostname or same-origin controls.

Deploy the MFA-capable server and portal before applying `supabase/calibugan_required_authenticator.sql` to the cumulative schema. This lets an existing account reach setup when the database gate changes. Once activated, existing AAL1 sessions lose private access on their next protected request; a current verified TOTP and AAL2 are required. The narrow database rollback retains all factors and records and does not itself remove the server's MFA requirement. Activation and rollback ordering are specified in [Required authenticator access](REQUIRED-AUTHENTICATOR.md).

## Verification and recovery

Committed SQL migrations under `supabase/` define the private schema and checked functions. Personal account provisioning is a separate installation action. The local SQL/RLS suite replays those migrations with synthetic Auth helpers and database roles; the browser suite uses controlled transport fixtures. These establish different evidence from real hosted authentication and provider behavior.

The live capability's forward migration, additive rollback, actor/action matrix and hosted verification gates are recorded in [Explicit live client access](LIVE-CLIENT-ACCESS.md). Preserve review grants and data when activating live memberships. Bind release claims to the exact migration, grants, commit, deployment and actual canonical user journey.

A selected owned matter can be exported as an encrypted recovery copy containing its complete bounded records and original document bytes. The passphrase remains in the browser. An isolated verifier restores authenticated archive contents against committed schema migrations without activating memberships or releases. This is an application recovery copy, not a hosted database or Auth backup; [operations and recovery](OPERATIONS-RECOVERY.md) records the provider limits and exact proof boundary.

### Stage 1 production activation

A source merge can land before the eight Stage 1 migrations and the private document service are ready. Vercel skips production builds from this source until the Production environment has `CALIBUGAN_STAGE1_RELEASE_ACCEPTED=true` and all three document gateway settings. Set the acceptance flag only with production release approval after verifying the hosted migration ledger, private buckets, gateway and scanner readiness. A separately triggered production build uses the same check. The existing production deployment continues serving while the hold is in effect. Preview deployments and ordinary local builds remain available.
