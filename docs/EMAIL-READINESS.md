# Client email readiness

The existing [invitation and recovery contract](CLIENT-ONBOARDING.md) remains in force. A verified existing account can accept a matter-specific invitation while email is disabled. The selected Supabase built-in sender restricts delivery to team members. A client's email address does not confer project membership.

On 9 December 2026 the [provider guide](https://supabase.com/docs/guides/auth/auth-smtp) limited built-in delivery to project team members. The [rate limits](https://supabase.com/docs/guides/auth/rate-limits) allowed two Auth emails per project per hour across all email-sending endpoints. A practice client must never be granted project administration access to receive mail. Keep general signup and password recovery disabled while this sender remains selected. An externally capable sender requires an owner decision and separate inbox testing.

## Read-only checks

Run `node scripts/check-email-readiness.mjs` from an authorized environment to read the canonical portal's anonymous admission check and its public `auth.flow` state. The script sends no cookies, email address or credential to the portal. It calls no signup, recovery or invitation action. A disabled portal exits with code 1. A transport error, missing private-cache protection or invalid response exits with code 2. An enabled portal exits with code 0 when the requested checks pass. This result says nothing about mail delivery.

For a separately authorized management read, add `--provider` and use an existing protected environment binding for `SUPABASE_ACCESS_TOKEN` with permission to read the dedicated project's Auth configuration. The fixed HTTPS destination is the [Supabase Management API](https://supabase.com/docs/reference/api/v1-get-auth-service-config) for project `upvrrdllwmcrpugwwibi`. Redirects are rejected. The script prints allowlisted booleans only. With no token it reports the provider as unavailable. Keep the operator credential outside the web application.

The provider checks look for custom SMTP fields, signup and email confirmation, the exact return URL, native verification links, TOTP support, provider capacity and incompatible challenges. Missing or unrecognized fields fail the corresponding check. An email hook needs its own review. The command cannot prove that SMTP credentials work, a domain is verified, quotas suffice, or a link reaches a recipient. Inspect any current-password or reauthentication controls for compatibility. Preserve them during testing.

## Observed state and the smallest sender decision

On 9 December 2026 the canonical portal returned a disabled email flow. The connected Resend account listed zero domains and a limit of 100 messages per day and 3,000 per month. No isolated recipient was contacted. The portal check does not reveal the Supabase SMTP settings, which were unavailable for management readback. Neither external delivery nor password recovery has been witnessed. Keep `CALIBUGAN_EMAIL_READY` off.

For an external pilot, the owner can authorize **Supabase Auth with Resend SMTP** for one named, firm-controlled sender subdomain and a designated test inbox outside the project team. This changes the current built-in-only delivery decision. Resend would handle recipient addresses and Auth message bodies, including verification links. Exclude matter data, limit provider log access and review retention before enabling it. The expected incremental sending charge is **US$0/month** within the [free allowance](https://resend.com/pricing), assuming existing DNS ownership, sufficient unused account capacity and no plan change. Domain acquisition, paid tiers and overages are excluded. Stop before exceeding available capacity.

| Setting | Proposed value or verification |
| --- | --- |
| DNS | An authorized DNS operator adds [the provider-issued records](https://resend.com/docs/dashboard/domains/introduction) for a dedicated subdomain such as `auth.firm.example`. Verify DKIM TXT, SPF TXT and the return-path MX. Leave the firm's mailbox MX intact. Disable open and click tracking. |
| Sender | Use `Calibugan` and an approved address such as `access@auth.firm.example`. The example domain cannot send mail. |
| [Supabase SMTP](https://resend.com/docs/send-with-supabase-smtp) | Host `smtp.resend.com`, TLS port `465`, user `resend`. Bind the password from a Vault-held [sending-only key scoped to the approved domain](https://resend.com/docs/api-reference/api-keys/create-api-key) through an authorized Auth administrator. Never place it in the portal, repository or diagnostics. |
| Auth | Retain email confirmation, native verification links, PKCE, current MFA and abuse protections. Allow the isolated origin's exact `/portal.html` callback on its own project. The canonical callback is `https://calibugan.vercel.app/portal.html`. Check both project and shared account limits before the trial. |

## Comparing the approved sender with the configured sender

After verifying the canonical project binding, an operator can run `node scripts/check-email-readiness.mjs --sender` with the same read-only management binding as above. Set `CALIBUGAN_SMTP_FROM`, `CALIBUGAN_SMTP_SENDER_NAME` and `CALIBUGAN_SMTP_DOMAIN_ID` independently from the approved sender record. Feed standard input a JSON object with `observedAt` (UTC timestamp ending in `Z`) and `domain` (the unmodified [Resend domain response](https://resend.com/docs/api-reference/domains/get-domain) from an authorized read). The checker requires a matching domain ID, a receipt at most ten minutes old and a maximum input size of 64 KiB. No Resend key is needed by this command.

The comparison checks the proposed SMTP profile, identity, DNS statuses, sending capability, tracking and native links as well as the general Auth checks. It recognizes a plain `{{ .ConfirmationURL }}` or a simple direct `<a href="{{ .ConfirmationURL }}">` anchor. Review differing templates and incompatible challenges separately without weakening protections. The operator must establish the receipt's origin. The check cannot authenticate a JSON file, verify the password, detect every template problem or demonstrate delivery. It targets only the canonical project and never activates email.

## Acceptance before public activation

1. Obtain approval for an externally capable sender and an isolated test recipient outside the project team. Confirm sender ownership, capacity, security controls and the exact allowed return URL for the isolated deployment. Use a separately authorized test environment with fictional data and no access to Live practice.
2. In that environment, issue one Review invitation to a fresh test client. Follow the received link in the initiating browser. Check the email-proof flow, password setup, authenticator enrollment and the absence of records before MFA. A different browser and a reused code must fail.
3. Confirm a client-only membership, denial of office and Live access, and visibility of only the intended approved release. Verify an unrelated client cannot retrieve it. Sign out and recover the password through the test inbox. Challenge the existing authenticator before the password change and again on the new sign-in. Verify the original password fails, the replacement works on a second device and the recipient binding is unchanged.
4. Record deployment identity, approximate delivery times, scope, pass/fail outcomes, persistence readback and approved cleanup. Exclude addresses, messages, links, authentication material and case contents. Obtain explicit release authority before enabling production. Repeat the approved checks against the exact release and pause activation if results differ.

The ordinary test suite runs `test/email-provider-journey.test.mjs` with a simulated inbox, Auth provider and PostgREST transport. It exercises the application session code, PKCE challenge verification and the actual database migrations locally. It makes no external request. This evidence cannot replace either mailbox or hosted-browser acceptance.

## Rollback

Set the existing email flag to disabled through the approved release path and verify the anonymous check again. The service now denies callbacks, email-proof MFA and password completion as well as new verification requests while disabled. Opening the verification flow clears outstanding verification cookies. Retire any superseded deployments with email still enabled. An already executed password change is not reversible by flag change. Pending provider links and tickets expire independently, so wait out their validity before re-enabling after an incident. Existing password sign-in, MFA, profile access and existing-account invitation acceptance remain separate.

[Supabase SMTP delivery restrictions](https://supabase.com/docs/guides/auth/auth-smtp) and [native email templates](https://supabase.com/docs/guides/auth/auth-email-templates) describe the provider assumptions.
