# Calibugan · discovery-to-plan integration (v3.0)

## Authority boundaries

The December 10, 2026 ChatGPT–Gemini v3.0 product agreement is the frozen eight-section **baseline**. The paralegal's reports are evidence about the firm's practice, not automatically verified Philippine legal authority, an owner-approved requirement, or authorization to modify the specification.

The live system uses the existing Calibugan Vercel project and dedicated Supabase schema \`calibugan_portal\`, not Google Forms or a parallel tracker.

## Automatic submission workflow

On a **confirmed** questionnaire submission the database \`discovery_plan_auto_map\` trigger:
1. Reads the submitted, durable answer revision and ready attachment metadata.
2. Maps each nonempty answer / supported attachment to relevant agreed-plan sections.
3. Writes immutable source-bound evidence links in \`discovery_plan_impacts\` (question number, answer revision, exact SHA-256 digest, owner, section).
4. Enqueues \`discovery_plan_ai_jobs\` as \`awaiting_processor\` once per invitation; no model processing is falsely marked complete.
5. Records evidence mapping events and leaves original answers, media and revisions untouched.

This is transactional, idempotent and does not depend on the paralegal keeping the browser open.

The current plan mapping is:
- Q1 (existing Google Sheet) → §4 MVP, §5 Google Workspace, §8 risks.
- Q2 (common government transactions) → §1 problem, §4 MVP, §7 validation.
- Q3 (exceptions and lawyer escalation) → §4 MVP, §6 lawyer control, §8 risks.
- Q4 (documents and proof) → §4 MVP, §5 Workspace, §6 original-source evidence.
- Q5 (lawyer/client progress) → §2 users, §4 MVP, §6 lawyer control, §8 risks.

Attachments are attached to their question's original evidence. Audio is not claimed to be transcribed and screenshots are not claimed to be OCR-reviewed.

## Working plan and decisions

The signed-in, MFA-verified **live attorney** opens \`/discovery-review.html\`, reviews source-linked questions and any attachments against baseline, and approves or rejects individual plan evidence links. Approval adds a traceable append-only record to \`discovery_plan_updates\` without overwriting or silently editing the agreed v3.0 baseline. Every decision retains its source, review actor and timestamp. The review RPC is owner-scoped and fails closed on duplicate decisions.

This is an automatically organized **working plan evidence register**, not a completed AI legal analysis.

## AI processing boundary

\`discovery_plan_ai_jobs\` is a durable queue, initially \`awaiting_processor\`. \`discovery_plan_ai_findings\` stores unverified, structured ChatGPT findings separately once a real authorized processor is available. Findings must:

- cite the *specific original question and evidence source*, not manufacture official Philippine law or case authority;
- clearly separate what MJ reported, what the model infers, what remains unknown, and what the lawyer decides;
- preserve the frozen baseline and never auto-approve consequential scope, legal interpretations or private client communication;
- avoid sending raw client/privileged details to an outside AI service without the firm's authorization;
- provide explicit state \`awaiting_processor\` / \`blocked\` if an authorized processor or necessary credential is unavailable.

An external OpenAI/Gemini API **is not configured by this migration**. Instead, a separate owner-authorized **ChatGPT scheduled automation** was created to check the persistent queue hourly, analyze confirmed submissions against the eight-section baseline and save unverified findings in the private table. This is a scheduled integration, not an instant database-triggered model call; the first future scheduled execution has not yet been independently verified. A direct ChatGPT analysis of the already-submitted questionnaire was saved with the exact source revision and processing receipt, without altering baseline decisions. If the automation lacks connector access on a later run, the queue must remain actionable rather than being falsely marked complete.

## QA and non-goals

- Synthetic SQL transaction verifies automatic mapping, baseline sections, owner-scoped reads, approval ledger and idempotency. Transaction rolls back.
- Node tests verify MFA-only portal authorization, role/scope denial and source mapping integrity.
- Chromium and WebKit browser tests verify the plan-evidence UI at phone and desktop widths, with synthetic source text.
- Existing questionnaire drafts and original files are not deleted, copied into public content, or sent to a third-party model by this migration.
- This product feature does not replace Google Sheets, alter live legal matters, create filings, or assert verified legal advice.
