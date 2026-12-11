# Website consultation intake

The public landing links to `/consultation.html`. Its same-origin API receives a name, email, optional contact number and parties, a category, a brief outline, and explicit review/contact consent. There are no uploads, automatic client accounts, bookings, engagements, messages or releases. The browser does not persist form contents in application storage or send them to analytics.

## Private destination and authority

`calibugan_portal.public_inquiry_settings` contains one configuration row with a scope, owner account, active flag and a SHA-256 hash of a dedicated submission capability. The runtime receives the corresponding 32-byte base64url secret in `CALIBUGAN_INQUIRY_KEY`; it is not a service-role or management credential. The SQL migration creates no active configuration and contains no credential or real account identifier.

Deployment order: apply `supabase/calibugan_public_inquiries.sql`, create the secret through the existing authorized Vault path, set the server environment value, bind the exact active practice attorney, and read back readiness. Use a separately verified Review scope and approved synthetic owner during testing. The public request cannot supply or override its destination scope or owner. Each received row snapshots its destination, so later configuration changes do not transfer earlier inquiries.

The Rullan-Borromeo page uses a separate, fixed API path and dedicated private routing record. The server selects the practice when loading its handler. Clients cannot choose an inbox. Both endpoints use the existing submission-only server capability. Challenge signatures and rate ledger hashes are distinct for each practice. A challenge from a previously opened Calibugan form remains valid only on its original endpoint.

Only the row's currently authorized owner can read or process it in the matching workspace. Other attorneys retain their existing office access and receive no inquiry data. Clients and anonymous callers cannot read the inbox or any underlying table. The designated owner must remain an active, verified attorney in Live or review operator in Review; revocation blocks new admission as well as existing protected actions.

The Intake page presents **Website consultations**. **Review for intake** opens the existing drawer for an explicit decision and starts the existing `pending_conflict` workflow. It never clears a conflict, approves engagement, creates membership, binds a recipient, or publishes a client release. **Close inquiry** retains the original and a private rationale. Imports preserve the source inquiry reference in matter activity. Repeating a completed import or closure with identical data returns the previous outcome; a conflicting retry is rejected.

## Submission integrity and abuse limits

The API validates host, Origin, Fetch Metadata, JSON type, an 8 KiB body limit, field allowlists and lengths, email, consent and a hidden honeypot. A server-issued HMAC challenge is bound to the Vercel-provided network address, starts accepting after two seconds and expires after an hour. The Vercel address is read only from its overwritten edge headers; a JSON-supplied address is ignored. See [Vercel request headers](https://vercel.com/docs/headers/request-headers).

The anonymous database RPC additionally requires the dedicated server capability. It checks the stored hash before admission and never grants anonymous access to the private schema or tables. Provider errors, secrets, raw payloads and account identifiers are not logged or returned by the handler.

Admission, exact UUID retries and rate checks are serialized in a PostgreSQL transaction. Limits are three new requests per network per hour, ten per network per day, two per contact address per day, one hundred globally per day, and at most two thousand pending inquiries. These are initial bounded defaults, not proof against every form of abuse. A known identical retry succeeds without consuming another slot. Reusing a request ID for different content is rejected.

Only keyed network/contact hashes are stored in the temporary rate ledger; raw IP addresses are not stored in inquiry rows. Rate rows older than 48 hours are removed during subsequent successful admission. The private inquiry itself remains available for practice record handling; closing an inquiry does not erase it.

When the response is uncertain, the browser retains the exact submission and request ID in memory, locks its inputs, and offers a retry of the same request. Successful confirmation clears the form and shows a non-sensitive reference. Validation rejection permits correction. No success is shown before the database receipt is verified.

## Verification and recovery

`test/public-inquiry.test.mjs` verifies validation, challenge binding/expiry, secret absence, server guardrails, provider error minimization and safe UI rendering. `test/public-inquiry-db.test.mjs` replays the committed SQL against isolated PostgreSQL, checking denied reads, scope/owner isolation, inactive owner behavior, minimal import effects, replay conflict and durable limits. Browser tests exercise both viewport sizes with simulated provider responses; those do not prove hosted writes.

Production proof requires actual public submission in the approved synthetic Review binding, authoritative database readback, owner-only inbox visibility, explicit import/closure and cleanup. The canonical Live binding must be restored and verified afterward. Record the exact deployment alongside the proof.

`supabase/rollback/calibugan_public_inquiries.sql` stops new submissions and preserves received inquiries, imported matters and audit history. Removing the environment key also fails closed. The additive migration leaves existing accounts, releases, files and office records unchanged.
