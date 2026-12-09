# Preparing work after an order

## Review exercise

Use a fictional, engaged matter in the review workspace. This exercise covers internal preparation after a lawyer has already checked a passage against the original and accepted or corrected the change. It does not assess a claim, generate a filing or send a client message.

1. Open **Research & drafts**. Attach one current reviewed order, then any relevant saved matter passages. An approved template inserts its text into the editor, preserving existing text. Start from a prior draft only if its earlier language is still useful. Check and reattach its current sources separately.
2. Attach a supported official quotation when relevant. Identify a proposition and personally check its support, applicability and treatment, or leave both fields empty for a topic reference. Manually entered links remain available for ordinary writing. They cannot be used as verified authorities in assisted preparation.
3. Open **Prepare from a reviewed order**. Choose a preparation brief, response outline or internal instruction. Choose the level of detail and optionally one open work item. Inspect the disclosure before deciding. Review scope and server approval for the exact fictional input are both necessary. A checkbox cannot authorize other material.
4. Inspect the proposed questions, source excerpts and internal actions. Compare conditions, omissions and qualifications in the full sources. A quoted phrase can still be misleading. Discard the suggestion or append it to the editor. Nothing is inserted automatically.
5. Revise the writing, compare with earlier work and check all references. Every edit clears the review confirmation. A changed selection invalidates a preview. After insertion the original references, order, propositions and writing options stay bound to the assisted text. Start a separate draft to use a different selection. Save only after counsel checks the result.
6. Reopen the private entry to check its permanent citation appendix and any prior draft reference. Assignment, confirmation, filing decisions and recipient-specific publication are separate acts.

## Input and output limits

The provider receives the chosen format and level of detail, the approved order passage, the current matter summary when present, any selected matter excerpts, the chosen work label, status and recorded date when selected, and selected checked public passages. The server uses short labels. It does not add account IDs, filenames, client details, template text, existing editor text, counsel's proposition or private record IDs to the provider request. Free text may itself contain identifying information. No redaction or anonymization is implied. Only allowlisted fictional examples are eligible.

The server checks current scope, record version, approved decision, original fingerprint, scan and download access. It resolves materials through the authenticated review and research operations, checks supported editions and quotes, and checks the context again on return and save. A provider result supplies up to three comparisons, each with two exact quotations, an issue category, a question, a proposed preparation action, a point for counsel to check and an optional exact public passage. New writing is restricted to questions and internal actions in a controlled English vocabulary. Invalid structures, unknown references, unsupported quotations and out-of-scope sentences fail closed. This constraint can reject useful wording. The editor stays available.

The application supplies headings, warnings, citations and unresolved questions. A legal proposition can appear as counsel's own statement only after explicit confirmation. Exact matching and screening for dropped qualifications cannot establish completeness, relevance or legal correctness. An abstention gives no assurance that other work is current. Longer or ambiguous directions need direct inspection. The system does not evaluate later treatment or prove the selected edition controls.

The editor retains unsaved changes only while its view remains open. Do not reload after an interrupted save until the result is reconciled. An unchanged retry uses the same save identifier. Cancellation cannot retrieve material already transmitted or undo provider charges. The provider request and authorization receipt are separate from the permanent private draft.

## Reproducible checks

Run `node --test test/assisted-draft.test.mjs test/assistance-runtime.test.mjs` for constrained output, selected evidence, the authorization boundary and the local application path. Run `node scripts/assisted-draft-browser.mjs` with `CALIBUGAN_QA_BROWSER` set separately to `chromium` and `webkit`. The browser exercise uses the real editor and preparation validator with synthetic records and simulated transport at 320, 390, 820 and 1280 CSS pixels. It checks disclosure, cancellation, consent, source drift, editing, save review and interrupted retry. It writes fictional screenshots to `CALIBUGAN_QA_OUTPUT`.

These checks do not verify live provider output, hosted operation, physical devices, lawyer acceptance or commercial value.
