# What the order comparison can find

The review screen checks the passage against one authorised matter. It presents possible connections for counsel to verify. The comparison runs in the browser and again on the server when counsel submits a proposal. The rules require no external model, credentials or network connection of their own. Saving and opening the protected file still require current access.

## Reading the evidence

A change in a hearing date may affect a task to confirm witness attendance even if that task never quotes the date. A document requirement may affect both a draft and a message already released. Compare the wording on the original page with the cited text from the existing record before deciding what to change.

| What appears | Evidence | What counsel should check |
| --- | --- | --- |
| Direct link | Selected docket row, saved dependency or release tied to that row | Whether the link still describes this event |
| Inferred connection | A recognised topic, quoted prior amount or identity, or attendance and scheduling language | Whether both passages concern the same obligation, event or person |
| Needs confirmation | A date mention, several possible events, ambiguous wording or a possible withdrawal with shared terms | Which event or obligation applies and what the original actually requires |

The source field is an exact slice of the submitted passage. The on-file excerpt comes from the target record. The service checks the original’s identity and the matter revision. The database checks the corresponding text and scope. These comparisons cannot prove that a human transcription or the extracted text matches the image on the page. Use the page viewer or downloaded original to check it.

## Supported wording

- The date check recognises common English and Filipino month names, ISO dates and unambiguous numeric formats. It can propose an explicit reset. An ambiguous day and month, missing replacement, disputed change or unresolved ruling requires review. The application never calculates a deadline from an email, service interval or assumed receipt.
- English clauses may identify a peso amount or financial obligation, a required or withdrawn document, an inspection, appearance, service task, party substitution, address, property identifier or venue correction. Currency comparisons preserve the original spelling. A financial recital by itself cannot establish an amount due.
- The comparison understands a limited set of terms, aliases and common substitution forms. It also compares distinctive document names and shared wording in a withdrawn requirement. A spelling change, differently described obligation, obscure abbreviation or nested condition can be missed. A matching phrase may refer to a different party or duty.
- The checker can flag an uncertain obligation with an unreadable sum or setting. Counsel must read the missing text before relying on it. A proposed value left blank is not a cancellation. A message from an earlier release may need separate withdrawal.
- The program treats document text as data. Some instructions aimed at software trigger a warning and suppress automatic suggestions. No passage can invoke a tool, open a link, execute code, publish content, reassign work or change a deadline through the comparison engine.

## Limits and follow-through

Scan one direction at a time. The engine inspects up to eight supported non-date directions and one explicit reset. A clause over 360 characters may require selecting a shorter, complete passage. The highlights show at most one connection per record. Separate directions affecting the same record still need individual review. On-file text is excerpted to 220 characters. Notices about unsupported language or omitted text should remain visible.

Brief-only review leaves the docket unselected. The occurrence of a date in a brief-only passage does not activate the saved links for that event. A document with an ambiguous association needs counsel to confirm the correct matter. Explicit links remain important for dependencies that have no shared language.

Only the authorised [matter projection](MATTER-REVIEW.md) participates. The program cannot inspect the firm’s external folders, earlier downloads or communications outside the supplied file. Stored changes, preserved history, team delegation, task completion and client release use separate protected operations. A finding alone performs none of these actions.

## Checks

Run `node --test test/matter-impact.test.mjs test/matter-directions.test.mjs test/matter-review-db.test.mjs`. The unit cases and database fixtures are synthetic. They exercise grounded wording, withheld suggestions, unrelated mentions, manual corrections, ambiguous associations and permission checks. They do not measure a firm’s detection rate. Use the [pilot method](PILOT-EVALUATION.md) with independently assessed matters for that evidence.
