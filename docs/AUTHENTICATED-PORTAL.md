# Calibugan authenticated client records

The public client link and legacy hosted #client route open /portal.html#client.
The authenticated release manager is /portal.html#manage, also linked from the office menu.
No PGlite worker, temporary workspace, local-storage database, or synthetic fallback is used by either portal route.

The private calibugan_portal schema uses individual verified Supabase Auth subjects, explicit scope memberships and AAL2. RPCs are SECURITY INVOKER, with private helper functions restricted to the caller's membership and role. Release records are immutable snapshots apart from revocation. Recipients see only their own active approved records, and document downloads check the release on every request. Only a text-document snapshot is currently supported. No confidential records are admitted to the review scope.

The live Supabase account rejected a new free project. A separate schema in the owner's existing general application project was provisioned for review records only, with no access to Rullan-Borromeo or other practice tables. Shared project-level administration and identity infrastructure are not the same as a dedicated project. A verified platform owner was granted review_operator access only, not attorney access to the live scope. No actual attorney or real client accounts were authorized. Do not provision live memberships until the firm approves its accounts and data isolation.

Environment variables on Vercel: CALIBUGAN_AUTH_URL, CALIBUGAN_AUTH_KEY (publishable key), CALIBUGAN_SESSION_KEY (32-byte base64 encryption key). No service-role key or PAT is required. All private sessions use encrypted HttpOnly Secure SameSite cookies; user identity is verified against the provider. MFA enrollment is only available to enrolled portal accounts. No automatic email or password reset is initiated.

The existing office sample engine and local reference workflows are not migrated into the authenticated portal; use the explicit release-management screen to publish to it. No local record is automatically uploaded. Local browser tests use an intercepted auth transport; actual Supabase RLS and approved-release/revoke isolation are tested separately using transaction-scoped JWT claims. A real owner login/MFA journey and firm acceptance are still required before describing the entire law-office platform as production-ready.

Applied migrations: calibugan_isolated_authenticated_portal and calibugan_portal_pre_mfa_membership_gate. Schema source is retained under supabase/; owner membership and review fixture provisioning are separate installation actions, not committed personal data.
