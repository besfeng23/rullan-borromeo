# Explicit live client access

## Delivery envelope

This change completes the approved dual-portal workflow for explicitly enrolled accounts on the dedicated Calibugan Supabase project `upvrrdllwmcrpugwwibi`. The current application source is `besfeng23/Calibugan`; the Mbanatao Vercel project owns `calibugan.vercel.app`. The old shared-project description in earlier release notes is historical.

The source change adds an optional recipient capability to a live attorney membership. The migration creates no users or memberships and enables no existing account. Applying the migration, granting the three approved existing accounts, and releasing the application are separate recorded operations. Review memberships and fictional review records remain separate from live work.

Acceptance requires a clean migration replay, real SQL/RLS behavior tests, service and browser tests, independent review, exact deployment verification, and the hosted role/recipient checks before declaring live activation verified. Source-only checks do not establish a successful provider migration or grant.

## Boundary and authority

`calibugan_portal.memberships.client_access` is a non-null boolean with default `false`. A database constraint permits `true` only on a `live` / `attorney` membership. The access RPC returns the field as `client_access`; request payloads cannot set it. Existing authenticated principals have no table mutation privilege on memberships.

| Principal and scope | Office actions | Client projection | Condition |
|---|---|---|---|
| Anonymous, unverified, banned, deleted or inactive account | Denied | Denied | Existing verified-account and active-membership gates |
| Review operator, review scope | Existing owner-scoped review office | Own approved review releases | Existing review behavior, independent of the new flag |
| Ordinary client | Denied | Own approved releases in its granted scope | Existing client role; the new flag stays false |
| Live attorney, flag false | Existing owner-scoped office | Denied | No implicit recipient capability |
| Live attorney, flag true | Existing owner-scoped office | Own approved live releases | Explicit recipient capability plus the normal release rules |

The flag does not grant a shared firm workspace. Each office query and mutation continues to require the authenticated owner. A dual-access attorney may receive another attorney's explicitly approved snapshot but cannot thereby open the other attorney's matter, internal notes, unapproved files or raw resource register. The client RPC and document RPC continue to require `recipient_id = auth.uid()` and a non-revoked release. An author can still read its own authored releases through the existing author path; the client projection excludes outbound releases addressed to someone else.

The latest `can_receive`, `recipients` and access RPC definitions add the explicit capability. `can_author`, authentication strength, public intake, membership RLS, office ownership, release approval, document limits and session handling remain unchanged. Conflict clearance and engagement are still separate decisions. A live release still requires a recorded engaged matter with the matching authorized recipient.

No public inquiry delivery, shared staff access, Google OAuth, payment collection or new external delivery is activated here. The accountable public recipient, contact details and terms have not been supplied for those separate services.

## Migration and grants

Forward migration: `supabase/calibugan_explicit_live_client_access.sql`. Apply it after the current portal migrations, including the password-only account gate. It is additive and runs in one transaction. It preserves function ownership and existing ACLs while retaining the existing explicit denial for anonymous callers.

The separately authorized installation grant must bind the three exact existing verified email/UUID pairs, insert only a `live` / `attorney` membership with `client_access=true`, and use the verified account email as a neutral live display label. It must not overwrite a conflicting existing live grant or alter the review row. Re-read identities, current grants, provider binding and applied schema immediately before that operation. Record only safe principal identifiers, affected rows and the resulting scope/capability in release evidence; never record passwords, tokens or keys. Existing sessions pick up the current membership on the next request.

## Revocation and recovery

For an individual live attorney, setting `client_access=false` stops future recipient-list eligibility, client reads and recipient document downloads. Its owner-scoped office access remains. Deactivating its live membership also removes office access in live scope. Neither change affects a separate review membership. Revoking a release stops future reads/downloads of that snapshot even when membership remains active. Already downloaded copies cannot be recalled by these controls.

Feature rollback: `supabase/rollback/calibugan_explicit_live_client_access.sql` restores the previous recipient rules and projects `client_access=false` to application sessions. It intentionally keeps the additive column, existing membership metadata and all business records. Ordinary clients, review operators and existing attorney office access continue to work. Re-enabling after rollback requires a reviewed forward migration restoring the three capability-aware functions; do not re-run the column-creation statement blindly.

An emergency rollback of the feature is separate from deleting or changing individual live memberships. If a grant itself was wrong, revoke the exact affected live membership through a separately recorded operation. Preserve release and audit history.

## Evidence scope

`test/portal-access-db.test.mjs` replays the committed portal migrations in a fresh PGlite PostgreSQL engine, supplies only a minimal Supabase Auth/JWT shim with synthetic principals, and executes real product SQL functions under the `authenticated` or `anon` database role. It checks default denial, ordinary clients, owner isolation, wrong recipient/scope, direct table access, explicit release approval, flag and membership revocation, document revocation, review preservation and the additive rollback. It contains no production accounts, credentials or business records.

This verifies PostgreSQL behavior locally; it does not verify hosted Supabase configuration, JWT issuance or real device authentication. Hosted readback, transaction-scoped synthetic RLS checks and the canonical browser journey must be recorded against the exact applied migration and deployment before claiming production verification. Current release evidence belongs in the reviewed PR when the Pandora project writeback grant is unavailable.
