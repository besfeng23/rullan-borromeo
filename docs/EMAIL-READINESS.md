# Client email readiness

The existing [invitation and recovery contract](CLIENT-ONBOARDING.md) remains in force. A verified existing account can accept a matter-specific invitation while email is disabled. The selected Supabase built-in sender restricts delivery to team members. A client's email address does not confer project membership.

On 9 December 2026 the [provider guide](https://supabase.com/docs/guides/auth/auth-smtp) limited built-in delivery to project team members. The [rate limits](https://supabase.com/docs/guides/auth/rate-limits) allowed two Auth emails per project per hour across all email-sending endpoints. A practice client must never be granted project administration access to receive mail. Keep general signup and password recovery disabled while this sender remains selected. An externally capable sender requires an owner decision and separate inbox testing.

## Read-only checks

Run `node scripts/check-email-readiness.mjs` from an authorized environment to read the canonical portal's anonymous admission check and its public `auth.flow` state. The script sends no cookies, email address or credential to the portal. It calls no signup, recovery or invitation action. A disabled portal exits with code 1. A transport error, missing private-cache protection or invalid response exits with code 2. An enabled portal exits with code 0 when the requested checks pass. This result says nothing about mail delivery.

For a separately authorized management read, add `--provider` and use an existing protected environment binding for `SUPABASE_ACCESS_TOKEN` with permission to read the dedicated project's Auth configuration. The fixed HTTPS destination is the [Supabase Management API](https://supabase.com/docs/reference/api/v1-get-auth-service-config) for project `upvrrdllwmcrpugwwibi`. Redirects are rejected. The script prints allowlisted booleans only. With no token it reports the provider as unavailable. Keep the operator credential outside the web application.

The provider checks look for custom SMTP fields, signup and email confirmation, the exact return URL, native verification links, TOTP support, provider capacity and incompatible challenges. Missing or unrecognized fields fail the corresponding check. An email hook needs its own review. The command cannot prove that SMTP credentials work, a domain is verified, quotas suffice, or a link reaches a recipient. Inspect any current-password or reauthentication controls for compatibility. Preserve them during testing.

## Acceptance before public activation

1. Obtain approval for an externally capable sender and an isolated test recipient outside the project team. Confirm sender ownership, capacity, security controls and the exact allowed return URL for the isolated deployment. Use a separately authorized test environment with fictional data and no access to Live practice.
2. In that environment, issue one Review invitation to a fresh test client. Follow the received link in the initiating browser. Check the email-proof flow, password setup, authenticator enrollment and the absence of records before MFA. A different browser and a reused code must fail.
3. Confirm a client-only membership, denial of office and Live access, and visibility of only the intended approved release. Verify an unrelated client cannot retrieve it. Sign out and recover the password through the test inbox. Challenge the existing authenticator before the password change and again on the new sign-in. Verify the original password fails, the replacement works on a second device and the recipient binding is unchanged.
4. Record deployment identity, approximate delivery times, scope, pass/fail outcomes, persistence readback and approved cleanup. Exclude addresses, messages, links, authentication material and case contents. Obtain explicit release authority before enabling production. Repeat the approved checks against the exact release and pause activation if results differ.

The ordinary test suite runs `test/email-provider-journey.test.mjs` with a simulated inbox, Auth provider and PostgREST transport. It exercises the application session code, PKCE challenge verification and the actual database migrations locally. It makes no external request. This evidence cannot replace either mailbox or hosted-browser acceptance.

## Rollback

Set the existing email flag to disabled through the approved release path and verify the anonymous check again. The service now denies callbacks, email-proof MFA and password completion as well as new verification requests while disabled. Opening the verification flow clears outstanding verification cookies. Retire any superseded deployments with email still enabled. An already executed password change is not reversible by flag change. Pending provider links and tickets expire independently, so wait out their validity before re-enabling after an incident. Existing password sign-in, MFA, profile access and existing-account invitation acceptance remain separate.

[Supabase SMTP delivery restrictions](https://supabase.com/docs/guides/auth/auth-smtp) and [native email templates](https://supabase.com/docs/guides/auth/auth-email-templates) describe the provider assumptions.
