# A pilot for recurring litigation work

**Proposed site** — the Philippine practice for which the Calibugan workspace is configured, subject to its confirmation that it handles repeated hearing orders and has suitable participants. No firm has agreed to this pilot in this record. No client material, fee, budget or actual purchasing authority is assumed.

**Decision** — would the person who controls the practice’s software budget purchase the supported workflow at a stated monthly price and agreed support level? Ask the firm to identify that person. A partner or practice owner is a candidate for that role. Keep every proposed role unfilled until the firm confirms it.

## One work sequence

Start in an isolated workspace with a fictional matter. Use a current brief, a hearing entry, one previous client message, an appearance draft, an open preparation task, an unrelated item with the same date and a dependent instruction with no date. Ask the firm to supply a previously unseen fictional order and, later, an amendment. Keep these separate from the [engineering challenge set](DETECTION-EVALUATION.md).

| Stage | Responsibility | Evidence to record |
| --- | --- | --- |
| Agree the comparison | Buyer and supervising lawyer | Current workflow including any AI, credible alternative available to the firm, scope, resources, price if offered, cutoff, unacceptable mistakes and decision criteria agreed before observing results |
| Establish the answer | Participating qualified lawyer, before seeing any product suggestions | Affected and unaffected records, material changes, correct cited passages, unresolved questions, required actions and intended client content. Keep this key under the firm’s control. Resolve disagreements independently of the software team. |
| Handle the order | Authorised matter owner | Start on receipt, confirm matter and original, inspect the scan and every missing page, correct uncertainty, check existing dependencies, make a reasoned decision and assign the agreed work. Record transcription and upload effort. |
| Finish assigned work | Eligible colleague, then owner | Colleague sees the task, reports completion and gets owner confirmation. Verify the new draft and retained old wording. In a second session, read the saved outcome again. |
| Check communication | Owner and a separate authorised test recipient | Check that the old linked milestone is withdrawn, inspect any independent text still in circulation, then approve only the intended text and recipient. Confirm absence of internal notes and other matters. Use a controlled test identity only. |
| Repeat without coaching | Ordinary operator | Introduce the later amendment. Check that the *current* record is reviewed and prior decisions remain intact. Observe return use on the next ordinary opportunity without a founder taking over. |
| Decide | Buyer and pilot lead | Review misses, unnecessary flags, incomplete work, effort, cost and recurring use alongside price. Record interest, agreement, activation and payment separately. A declined purchase or an inconclusive result is valid. |

Use the same starting snapshot, permitted sources, end condition and cutoff across methods. Rotate their order and use equivalent but distinct files to limit learning effects where possible. Do not remove AI, support or established shortcuts from the current method. Log any difference in starting conditions with the firm. Keep an unavailable alternative out of a two-method comparison. A failed attempt with an available alternative stays in the data.

The pilot lead supports access, upload faults and restoration. The comparison observer records assistance without operating the product. Counsel retains legal decisions and approval of each release. Stop the affected exercise if the wrong record appears, a release is unintended, an approved original is missing or the current file cannot be established. Preserve evidence through the approved private process and count the failed attempt. Keep the firm’s existing monitoring and docket procedure in place throughout the pilot.

No contact or provider activation is part of this protocol. Follow [hosted acceptance](CLIENT-PILOT-ACCEPTANCE.md), [sender readiness](EMAIL-READINESS.md) and [document safety](PRIVATE-OBJECT-DOCUMENTS.md) before external participation. Obtain separate permission for real material, pilot accounts, cost, communication and any external processing. Use synthetic or explicitly authorised de-identified material. A task assignment cannot substitute for a practice account.

## Local measurement

Use the [blank observation sheet](PILOT-SESSION.md) once per incoming change and roll up return use only once per comparison period.

With Node.js 24, run the following command to check the input format using [fictional numbers](../evaluation/synthetic-pilot-v2.json). Replace every example observation before a real analysis. The sample includes an unfinished alternative, a coached session and unconfirmed work. Its numbers are neither targets nor observed buyer data.

```sh
node scripts/evaluate-pilot.mjs < evaluation/synthetic-pilot-v2.json
```

For observations, keep a separate file **outside this repository** on an approved device and supply it through standard input. The program reads at most 16 MiB, rejects unexpected fields and arbitrary text, and prints aggregates. It makes no network requests or database reads. Do not record addresses, names, dates, matter identifiers, legal text or authentication details. Keep individual adjudication and the evidence for commercial events under firm control. Use aggregates only with permission.

### Shared input contract

The top-level keys are `version`, `scenarios` (1–10,000 matched rows), `returnUse` and `buyer`. Each scenario has a unique local `sequence` from 1 to 10,000, the agreed counts `affected` and `unaffected`, and attempt objects keyed `existing`, `alternative` and `calibugan`. Use whole nonnegative counts and integer Philippine centavos. Record zero only for a measured zero. A missing observation is an evidence gap.

| Attempt field | How to count |
| --- | --- |
| `completed` | True only when counsel confirms an action and the intended user can retrieve it again. Track completion of that work separately. |
| `elapsedMinutes` | Receipt to confirmed action or time to the cutoff for an unfinished attempt |
| `effortMinutes` | Total person-minutes across intake, uploads, transcription, source checks, corrections, assignments and follow-through. Include hands-on support once. |
| `unbillableMinutes` | Portion of total effort the firm cannot bill |
| `corrections`, `duplicateEntries`, `duplicateUploads` | Counts of actual rework |
| `missed`, `falseFlags` | Count unique affected items overlooked, including unassessed work at cutoff, and unaffected items incorrectly flagged. Review against the lawyer’s prior answer. |
| `processingCentavos`, `supportCentavos` | Processing cost and allocated support cost using the same basis across methods, including unsuccessful attempts |

Each method in `returnUse` contains `eligibleUsers`, `returningUsers`, `independentReturners` and `repeatSessions`. Count only people who had a real opportunity to return. Independent returners are a subset who returned unprompted without coaching. Additional sessions are counted separately. No opportunity means no evidence.

The `buyer` object records `monthlyPriceCentavos` and a `response` of `yes`, `no`, `undecided` or `not_asked`. Use null for the price only when no offer was made.

### Extended observations in version 2

Version 1 keeps its original three-method format. Version 2 adds the following fields. If the firm cannot access an alternative, omit `alternative` both in `returnUse` and **every** scenario in a separate version 2 file. Comparisons then cover only the remaining two methods. Never combine two- and three-method results into a single headline.

| Location | Required additional fields |
| --- | --- |
| Scenario | `actionsRequired` is the lawyer’s pre-agreed count of actions to complete by cutoff, common to every method. |
| Attempt | `correctionMinutes` is a subset of effort, including time to repair unsupported text, misread dates and wrong assignments. |
| Attempt | `propositionsChecked` and `unsupportedPropositions` count factual or legal statements adjudicated by counsel and those without adequate support. A topical match alone does not count as support. |
| Attempt | `assessment` is `reviewed`, `abstained` or `failed`. Use the primary method’s result before a human fallback. If counsel finishes manually, include that effort and keep the original failure or abstention. |
| Attempt | `coached` is true if a founder or helper directed or operated the attempt. |
| Attempt | `assigneeConfirmed` counts required actions reported complete. `ownerConfirmed` counts the subset checked and accepted by counsel. A task assignment alone satisfies neither. |
| Buyer | `agreementSigned`, `activated` and `paymentCollected` are separate booleans. Use null for unknown or unverified facts. Do not infer one from another or from interest. |

## Interpreting results

Time comparisons include only scenarios completed by all **included** methods. The report shows the excluded count. For each comparator, the paired difference is the median of each scenario’s Calibugan value minus the comparator’s value. A negative time difference means Calibugan took fewer minutes.

Totals cover all attempts. Recall is the share of affected items flagged. Precision is the share of flags that were correct. False-positive rate is the share of unaffected items flagged. Cost per completion includes the costs of unsuccessful attempts. Rates are fractions rounded to four decimals, with null for a zero denominator. The extended `review` report sums total effort including incomplete attempts and separates owner confirmation, outstanding work, coaching, unsupported claims, manual fallback and correction effort. `independentlyCompleted` counts uncoached completions with all required actions confirmed. A manual fallback can reach this endpoint, so inspect abstentions and failures too. It is not a return-use count. The separate `independentFollowThrough` comparison pairs only scenarios where every included method reached this endpoint without coaching. Do not draw a conclusion from a null median or an insufficient number of observations.

For fixed fees, compare delivery costs with the fee. For hourly work, separate avoided administration from billable time and check whether extra capacity became paid work. Include overhead, setup and support when assessing price. Do not infer increased revenue. Repeat across ordinary changes until the buyer has enough evidence to judge fit. Do not substitute a fixed period or a fabricated savings target for observations.
