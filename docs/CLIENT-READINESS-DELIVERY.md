# Client readiness release — 9 December 2026

## Authority and baseline

The owner approved the client-readiness work with “do it”. This lane covers private document storage, document quarantine and the complete attorney/client journey, while preserving the independently active required-authenticator lane.

Repository: `besfeng23/Calibugan` (repository ID `1487397833`). Production branch: `calibugan/private-chambers`. The work began from production commit `a359039a414c96d57d063dcfd8c1f7330d28cb06`, exact tree `d861a87dfe03c90cd8feba9264e8c1b5cb8799a7`. While this candidate was being verified, the separate required-authenticator release reached production. Fresh Vercel readback at 08:41 UTC on 9 December confirms deployment `dpl_EN2QMF4B2kKHFN1q7SLuZxaMEK8Z`, commit `df6f40ef541768935a04d0749473a07711f229a6`. The candidate now incorporates all 23 hashed MFA source files, reconstructing its exact tree `4dfeba07000e356ceb9914e97fca7517d324f56c`; human authentication and current-factor gates are retained. A separate read-only hosted database check confirms the authenticator migration and AAL2 gate. The document schema is not installed. Reconstructed local baseline commits have different ancestry and must never be force-pushed as production history.

Pandora project retrieval currently returns `project_not_allowed`. The configured Vault `Github_supabase` identity is `pandora-rvw-314296438-20260820`; fresh repository read returns 404. Repository publication, current branch reconciliation and CI require working authorized access. These failures do not constitute permission to use a different account or bypass project controls.

## Intended behavior

- Preserve file IDs, matter ownership, release IDs, per-part recipient authorization, session privacy, and encrypted recovery.
- Keep the existing 25 MiB file and one-MiB transfer contract. Storage allowance changes require an explicit operational capacity decision.
- Add private object storage behind the existing document operations, with immutable object keys derived from approved upload records.
- Complete uploads into quarantine. Only a real, current, exact-byte ClamAV result may authorize download, publication or recovery.
- Bind scan results to the original object identity, size and SHA-256, a leased job and an authenticated worker. Do not expose a mark-clean endpoint.
- Keep provider storage credentials and object locators off browser responses. Ordinary authenticated accounts receive no direct object download/signing permission.
- Preserve old database originals. Copy, verify and scan before any storage cutover; do not silently certify old files.
- Show useful pending/error states in the existing document workflow and keep blocked originals visible in metadata.

## Boundaries

No Gmail SMTP activation, sender-domain purchase, bulk invitations, messages to clients, real client data fixtures, destructive document cleanup, broad Battle merge, billing/e-signature claims, or changes to the other authenticator working copy.

The Supabase built-in email sender remains the owner's existing choice. Outside-client invitation and recovery delivery remain an operational dependency. A persistent private scanner host and narrowly scoped machine identities must exist and pass acceptance before activating new uploads. Source implementation alone does not satisfy activation.

## Acceptance and release gates

1. Existing tests/build remain green; focused database tests exercise denied roles, quarantine gates, idempotency, concurrent/stale leases, full object binding and atomic evidence writes.
2. Storage adapter/worker tests exercise exact bytes, corruption, a real ClamD protocol, malware response, timeouts and credential-safe errors.
3. The synthetic attorney/client-only journey proves upload → quarantine → clean scan → explicit release → client download → revocation → recovery, with desktop/mobile rendering evidence. Local/intercepted and real hosted evidence are labeled separately.
4. Independent Gemini review inspects the exact candidate diff and tests; findings are resolved and relevant checks rerun.
5. Reconcile the exact current branch before remote publication. The candidate already incorporates the verified authenticator source tree; remote ancestry and any later changes still require authorized GitHub access. Require exact candidate CI and deployment readback before a production-complete claim.
6. Before activation: actual private scanner health, clean and harmless malware-test acceptance, freshness/lease/outage behavior, copy-first migration manifest, record/release fingerprint parity and safe rollback.

## Rollback

The new capability starts disabled. A source/schema staging deployment must not strand existing uploads or existing records. Once quarantine is activated, disabling new uploads is safe; removing the clean gate is not an acceptable rollback. Existing database originals remain retained for recovery and any physical-storage rollback must preserve the same scan/permission gate. Destructive retention cleanup is a separate task.
