# Evaluating repeat use and matter changes

Run `node scripts/evaluate-pilot.mjs < observations.json` locally. The tool reads up to 16 MiB of strict JSON from standard input and prints aggregate results. It has no network, storage, account or email integrations. It never reads the portal database. The schema rejects additional fields and arbitrary text. Keep the observations outside the repository and use aggregate results only with the firm's permission.

## Collecting comparable evidence

A firm should nominate an ordinary incoming change and an attorney should identify which prior items actually need review. The lawyer adjudicates disputed items. Reproduce the same starting state, available sources, end condition and interruption rules for three methods. Use the firm's existing process, including any AI already in use, a credible alternative of its choice, and Calibugan. Rotate the order to limit learning effects. Use synthetic or explicitly authorized, de-identified material. Never enter matter numbers, dates, names, client text, contact details or user identifiers into the evaluation file.

Each scenario includes all three attempts. Preserve incomplete attempts and their costs. Record misses and false positives against the agreed set as of the same cutoff. An item not assessed before the cutoff counts as missed if it needed review. A reviewer should distinguish a flagged item from an item actually corrected. Mark an attempt complete only after a lawyer confirms the action and the intended user can retrieve it again. Keep an independent count of return use when the next ordinary work opportunity occurs. Exclude coached walkthroughs from independent returns.

## Input contract

The top-level keys are `version` (integer 1), `scenarios` (1–10,000 matched rows), `returnUse` and `buyer`. Each scenario has a unique `sequence` from 1 to 10,000, the agreed counts `affected` and `unaffected`, and three attempt objects keyed `existing`, `alternative` and `calibugan`. Sequence is only a local ordinal. Supply only whole nonnegative numbers except the specified boolean and buyer response.

| Each attempt requires | Meaning |
| --- | --- |
| `completed` | Boolean indicating the agreed end condition was reached |
| `elapsedMinutes` | Receipt to confirmed action, or time spent until the agreed cutoff |
| `effortMinutes` | Combined person-minutes including rechecking and corrections |
| `unbillableMinutes` | Portion of effort the firm cannot bill |
| `corrections`, `duplicateEntries`, `duplicateUploads` | Counts of actual rework |
| `missed`, `falseFlags` | Affected items overlooked and unaffected items incorrectly flagged |
| `processingCentavos`, `supportCentavos` | Processing cost and allocated support cost in Philippine centavos, using consistent assumptions across methods |

Each of the three keys within `returnUse` contains `eligibleUsers`, `returningUsers`, `independentReturners` and `repeatSessions`. Count only users with an opportunity to return. Independent returners are a subset of returning users. Count additional sessions separately from people.

The `buyer` object contains the Calibugan offer's `monthlyPriceCentavos` and a `response` of `yes`, `no`, `undecided`, or `not_asked`. Use null for the price only when no offer was made. A buyer's stated willingness to purchase is distinct from a signed contract or collected payment.

A complete synthetic input is constructed by `sample()` in [the pilot tests](../test/pilot-evaluation.test.mjs). Run `node --test test/pilot-evaluation.test.mjs` for the offline checks.

## Interpreting results

The time and correction comparisons include only scenarios all three methods completed. The report counts every excluded scenario. For each comparator, the paired result is the median across individual Calibugan-minus-comparator differences. A negative time difference means the Calibugan attempt took fewer minutes. Check unfinished counts alongside speed.

Accuracy, rework and cost totals include all attempts. Recall is the share of affected items flagged. Precision is the share of flags that were correct. False-positive rate is the share of unaffected items flagged. Cost per completion includes processing and support for unsuccessful attempts too. The tool reports fractions rounded to four decimals, costs in centavos and null when a denominator is zero.

These measures cannot establish a revenue increase. For fixed-fee work check total delivery costs against the actual fee. For hourly work separate billable time from avoided administrative effort. Include hosting, acquisition and other overhead before deciding whether the quoted price is sustainable. Review the firm's decision with its buyer and record pilot limitations. No savings target or pilot length is assumed.
