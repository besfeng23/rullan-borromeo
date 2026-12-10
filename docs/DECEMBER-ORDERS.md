# December order review exercise

This exercise asks whether an incoming order brings the appropriate existing work back to counsel. The scope is provisional. A separate software evaluator wrote the English excerpts and expected outcomes after the deterministic comparison was frozen, using the existing evaluation interface. No participating lawyer has adjudicated these labels. The previous evaluation, including the earlier reserve's first 13 of 23 and later replay of 23 of 23, remains in [the original record](DETECTION-EVALUATION.md).

## Order of operations

On 9 December 2026 at 13:20:26 UTC the comparison was frozen at the two detector file hashes from commit `45dc1b6e31925c01a08677325a1e0249606556aa`. At 13:21:27 the evaluator fixed the [11 excerpts, 43 records and expected outcomes](../evaluation/december-orders.json) at SHA-256 `562d2c7dd917f22e5aa41dd10903dc08bb26098aa0222ec7b377fa230bee2529`. At 13:22:04 both file hashes were checked again and the first comparison ran. These times are local execution observations. No independent timestamping service was used.

The [first pass](../evaluation/december-first-pass.json) and [post-fix replay](../evaluation/december-replay.json) retain distinct detector hashes, results per case and observed elapsed times. The evaluator saw the errors before changing the code. This set is now regression coverage. A new, independently labelled set is necessary to assess generalisation.

| Observation | First pass | Replay after repairs |
| --- | ---: | ---: |
| Relevant records surfaced | 21 of 26 | 26 of 26 |
| Relevant records missed | 5 | 0 |
| Unnecessary flags | 2 of 17 | 0 of 17 |
| Sampled direction phrases shown with their intended record | 8 of 11 | 11 of 11 |
| Unsupported direction classes or values | 1 of 9 | 0 of 10 |
| Flags missing exact paired quotations or an explanation | 0 of 23 | 0 of 26 |
| Explicit date replacements identified | 2 of 2 | 2 of 2 |
| Required review warnings observed | 2 of 4 | 4 of 4 |
| Abstentions | 4 of 11 | 4 of 11 |
| Execution failures | 0 | 0 |
| Minimum additions and removals to correct the flag list | 7 | 0 |
| Elapsed milliseconds across all cases, including projection and scoring overhead | 40.088 | 42.455 |

The initial comparison missed two items at a conference moving online and three affected by a vacated production duty. It flagged an unrelated audit and a different hearing. A date reset mentioning a document also produced an unsupported document direction. The first branch of a conditional obligation obscured the alternative. A single record affected by both conference arrangements and an exchange requirement showed only one direction.

The repair checks for distinct hearing labels, preserves adjacent directions when the same existing passage supports both, and shows an adjacent conditional alternative for the same actor. A conditional setting needs confirmation before a date can be suggested. Quotes remain bounded to 360 characters. Nonadjacent directions, longer passages, alternative wording, separate fields and conditions that depend on another page can still require manual review. Inspect every page and each instruction separately. A matched record can still have missing implications.

Two older errors were also repaired. The system distinguishes completed historic review from a continuing production duty, and it flags a general overview of multiple settings without choosing one. The original 16 cases now replay at 41 of 41 relevant records with no flags among 32 unrelated records. The prior eight-case reserve replays at 23 of 23 with no flags among 17 unrelated records.

### Separate integration example

The application smoke check also exposed a missed dependency when the first sentence rejected a copy and the next requested the original instrument. Both the draft and the general exhibit-preparation task were missed at first. The revised comparison preserves adjacent evidence and raises those two items as uncertain. It checks the specific instrument in the draft and excludes tasks limited to other material. The existing smoke example now shows two of two expected items and no other flags. This is a disclosed repair, outside the reserve. Run `node scripts/check-assisted-journey.mjs` without arguments to check the local preview and deterministic result without sending data.

## Reproduction and limits

Run the following from the candidate checkout with Node.js 24.

```sh
node scripts/evaluate-december.mjs
node scripts/evaluate-detection.mjs
node scripts/evaluate-detection.mjs --reserve
node --test test/december-orders.test.mjs test/detection-evaluation.test.mjs test/matter-directions.test.mjs test/matter-impact.test.mjs
```

For a historical replay, use a separate checkout of this candidate and replace only the two comparison files under `preview/` with the files from the frozen commit. Check their SHA-256 hashes against the first-pass record. Retain the current evaluation script and dataset. Timing varies by machine and run.

Each row is a self-contained matter snapshot. The first two simulate an order and its reversal. They do not exercise persistence. Only review text, extraction status, the existing records and an empty dependency list enter the detector. The scoring code compares record identity, literal excerpts, permitted direction classes, selected values, event choice, required warnings and case-specific phrases. The phrase checks sample individual directions on particular records, including two directions on a single draft. Presence of a phrase does not establish legal relevance. An abstention means no confident direction, event selection or new date. Tentative flags can still accompany an abstention.

The incomplete scan is simulated with footer text and an incomplete-extraction marker. Actual image recognition, external model calls and hosted workflows were outside this exercise. It incurred zero provider calls and zero model fees. The elapsed times include the local projection and generic flag scoring, excluding independent direction rescoring. They provide no estimate of network latency. The number of flag additions and removals excludes transcription and substantive corrections. Lawyer time and completed follow-through remain unmeasured.

For the provider comparison, freeze an approved synthetic request set and the application build first. Use the same complete source projection for both paths. Score additional supported records, new false alarms, exact quotations, effect-level omissions, abstentions, failed responses, elapsed time and billed usage separately. The current report provides no evidence of model uplift. A qualified lawyer must independently assess new examples and disputed propositions before any practice-level effectiveness claim.

## Further independent challenge after the first repairs

A second evaluator locked [eight additional synthetic snapshots](../evaluation/followup-orders.json) at 13:42:05 UTC on 9 December 2026, before running them on commit `b78b53505f8e8269b36059b3501d7a16c56e51cd`. The label SHA-256 is `aa060a72ccd675f4df0c1b6a3a265be2321cdf7e2799ac9ac5676faa0790d8d2`. The evaluator used only the detection interface before setting those expectations. No model, real matter, attorney or customer was involved.

The [first pass](../evaluation/followup-first-pass.json) identified 10 of 17 affected records and flagged none of 10 unrelated records. Seven additions were needed. Three snapshots had no flags, including one incomplete page that warranted abstention. Warnings accompanied all four snapshots with misses. Only one of two replacement dates was proposed. The run took approximately 51 ms, with zero runtime failures and no fabricated quotation pairs under the substring check. That check cannot judge semantic support. A separate assembly instruction was missed even though the inspection records were flagged.

Misses involved a conditional substitute statement, correction of a party name, relief from personal attendance, and returning a hearing to its earlier setting. The changes now require a specific named role for the supported spelling correction, check the previous assembly point against instructions, distinguish a waived appearance from a hearing cancellation, and handle an explicit return date while rejecting competing dates. Check conditions, simultaneous instructions and unrelated dates even when every expected item appears.

Run `node scripts/evaluate-followup.mjs` to reproduce the [repaired replay](../evaluation/followup-replay.json). The [new tests](../test/followup-orders.test.mjs) maintain the initial results alongside the required regressions. The repaired replay found 17 of 17 affected records and flagged none of the 10 distractors. Both date proposals matched the supplied labels, and the incomplete excerpt produced no flags. The replay is no longer blind. It measures supplied text, not OCR quality, model lift, completed assignments, operational latency or human correction time. Further generalization claims require a new, independently labelled study.
