# What the change detector found

These are developer-authored challenges, with no real matters or lawyer adjudication. A separate evaluator marked the records that merited review before inspecting the detector. No case carries preselected work, explicit dependency links or suggested dates as inputs. A warning about uncertainty is useful but does not cancel a missed record.

## Reproduce locally

Run from the repository root under Node.js 24.

```sh
node scripts/evaluate-detection.mjs
node scripts/evaluate-detection.mjs --reserve
node --test test/detection-evaluation.test.mjs test/pilot-depth.test.mjs test/pilot-evaluation.test.mjs
```

The [first set](../evaluation/matter-review-v1.json) contains 16 passages and 73 records. The [reserve](../evaluation/matter-review-reserve.json) contains eight different passages and 40 records. Each row has a plain-English reason, source text, fictional snapshot and zero-based indexes of records requiring review. The test pins both files by SHA-256. The script sends only passage, extraction status and synthetic records to the real detector in memory. It makes no requests and runs no file, client, assignment or provider operations.

The two amendment rows are independent snapshots of an assumed sequence. They test whether a reversal is interpreted against the later record. A browser session and database readback are needed to prove persistence, task completion and recipient isolation. The damaged passages stand in for incomplete extraction. Actual optical recognition, page quality and scan eligibility need separate browser and scanner checks.

## How to interpret the counts

- An affected item is counted once by type and identifier. A miss means a labelled item was absent. A false flag means a flagged item was labelled unrelated. Duplicate findings and unknown targets have separate counts. An exception counts as a failure and leaves every relevant item in that row missed.
- An abstention means the detector chose no docket record or replacement date and produced no definite direction. This includes correct abstentions on unchanged information. Tentative record flags can still be useful. The report separately counts abstentions that missed work, and cases without any flags.
- Required warning checks look for scenario-specific wording in the displayed warnings. They cannot establish that the reader understood the issue. A clear date change is scored separately against its expected replacement. A conference with two possible docket records permits a candidate date but no automatic selection.
- A proposition is counted unsupported if its quoted passage or values are missing from the source, its class or replacement contradicts the case key, or a date or target selection lacks the expected support. The initial run revealed that exact quotations alone could misclassify a document as a party or treat an auxiliary verb as a name. The evaluator added direction class and prior/replacement checks, then rescored the first implementation before opening the reserve. The original relevant-record labels did not change.
- A finding lacks evidence if the source or existing-record excerpt is absent, its connection is unclassified, or its reason is empty. These are mechanical checks. A verbatim, topically related quotation can still fail to support a legal conclusion. No automated count certifies correct legal interpretation.
- Human correction time and completed follow-through are null in the detection report because this exercise did not observe either outcome. Record them in the [two-stage pilot](PILOT-EVALUATION.md). A volunteer lawyer must independently identify affected records, adjudicate propositions and review omissions on a fresh set.

## Engineering observations on 9 December 2026

The checkpoint was the application detector at `d5d5e6bfdd945ce049a6a0d31212cbd376428f47`. The first revised pass was captured before passing failure classes to the implementer. Later checks against those same 16 cases are regression checks. Do not combine them with the reserve or present the repeated set as unseen.

| 16-passage set | Found of 41 | Missed | False flags of 32 | Abstentions | Failures | Required warnings shown of 5 | Clear dates correct of 4 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Checkpoint | 12 | 29 | 2 | 11 | 0 | 2 | 4 |
| First revised pass | 32 | 9 | 1 | 6 | 0 | 5 | 4 |

The checkpoint emitted no structured non-date directions. The first revised pass returned 12 directions, with two unsupported party propositions on manual inspection and rescoring. Its missed classes included documentary withdrawal, an obscured amount, indirect service preparation and ambiguous docket work. The first revised JavaScript hashes are `5eca60e5f514ee67596a82d281670188c29b1dcf838ccf367bc46c7f023298ba` for the impact module and `18918e18b08581e708989320a89bcb2dcc4fa7d470edca91e939bb2d55ea3bad` for the direction module.

### Blind reserve

The implementer froze the detector before the first evaluation of the eight reserve passages. The evaluator authored those passages after seeing the types of errors in the original set. This is a deliberately difficult, synthetic engineering sample. It cannot estimate the prevalence or severity of failures in a Philippine practice. The [first-run record](../evaluation/detection-observations.json) includes the two detector file hashes, dataset identity, counts and item indexes. There were no exceptions, unknown targets, duplicates or missing quotation fields in either run below.

| At first reserve run | Found | Missed | False flags | Abstentions | Required warnings shown | Clear dates correct | Unsupported directions identified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original set after feedback | 40 of 41 | 1 | 1 of 32 | 5 of 16 | 5 of 5 | 4 of 4 | 0 of 13 |
| Blind reserve | 13 of 23 | 10 | 2 of 17 | 4 of 8 | 2 of 3 | 1 of 1 | 0 of 4 |

On the original set a historical accounting statement drew a needless flag. A general brief about two conferences was missed. The detector correctly declined to select a specific event in that ambiguous passage.

On the reserve, the detector flagged both an expense with the same amount and a loosely related rental task. It missed four items when an order dispensed with a translation requirement. It offered no dependency flags for three items attached to a hearing with an ambiguous date or three attached to a hearing whose new date was unreadable. In both hearing cases, the operator received a warning and no replacement date. A direction to update the witness list was identified, but a deferred ruling regarding an extension in the same passage received no warning. Abstaining from an unsupported date was appropriate. Counsel still needed to inspect the older work.

**Use the queue to prioritise inspection. An empty result does not establish that work is current.** Read the original, inspect the whole file for dependencies and verify each direction separately. The reserve is no longer unseen once the results have been reviewed. Any later replay must be identified as such.

### Replay after reserve feedback

The implementer then received the failure classes. The updated detector distinguished incidental amounts, flagged deferred rulings, matched an obligation that was dispensed with and brought forward earlier hearing work while declining to resolve either unclear date. One intermediate change added three unsupported directions. The checks caught those before the final replay. The corrected replay used the unchanged datasets and the hashes in the final two [evidence entries](../evaluation/detection-observations.json).

| Post-feedback replay | Found | Missed | False flags | Abstentions | Required warnings shown | Clear dates correct | Unsupported directions identified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original set | 40 of 41 | 1 | 1 of 32 | 5 of 16 | 5 of 5 | 4 of 4 | 0 of 13 |
| Reserve after disclosed errors | 23 of 23 | 0 | 0 of 17 | 3 of 8 | 3 of 3 | 1 of 1 | 0 of 7 |

Both replays completed without execution failures, missing evidence, duplicate flags or unknown targets. The accounting and general-brief errors remained in the original set. The replay demonstrates the repair of known examples. A fresh, lawyer-labelled set is needed to estimate usefulness on unfamiliar orders.
