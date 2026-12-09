# Evaluating model assistance without private information

The ordinary matter comparison runs inside the application. It does not call Gemini. The [optional public reading aid](MATTER-RESEARCH.md) has its own key, workspace, explicit invocation, passage digest and spend controls. Its limited task is to pick an exact quotation in a separately authorised public passage. Neither the reading aid nor this benchmark authorises a private review of the repository.

## Candidate and evidence

The [stable Flash-Lite model](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) supports [structured extraction](https://ai.google.dev/gemini-api/docs/structured-output). The short paired quotation task has no need for tool access, web search, long context or generated legal prose. Its small inputs and latency budget make this model a candidate for measurement. No live result, model selection for production, or cost reduction has been established.

The standalone operator script has exactly five fictional cases. Each supplies one short order and two fictional existing records. The labels cover a reduced deposit, substitution of a document, missing evidence, injected instructions, and a dispensed appearance. The expected links are withheld from the request. All five inputs are visible in the script. No file, database, portal request or arbitrary prompt can enter the benchmark.

- A separate operator runtime must inject the Vault binding for `CALIBUGAN_GEMINI_API_KEY`. Leave the synthetic evaluation switch unset until the data destination and spend are authorised. An ordinary invocation returns a disabled result and makes no requests.
- Only an explicitly approved run uses `CALIBUGAN_SYNTHETIC_EVALUATION=approved node scripts/evaluate-public-model.mjs --synthetic-only`. This switch is an operational interlock. It does not grant billing or data authority. Bound provider spend independently. At most five requests can be sent per run, sequentially, with a 12-second timeout and up to 1,024 output tokens per case. No retries or redirects are permitted. Cancellation discards the outstanding result but cannot recover a charge.
- Validation checks one stopped candidate, a bounded payload, no executable parts, exact keys, unique record indices and literal quotations from both sides. The run stops on the first failure. Partial runs have no final missed-item score. Output contains only aggregate counts. The synthetic cases are development examples. A valid quote can still be irrelevant.
- Repeat any approved benchmark against a fresh, independently labelled sample before choosing a model. Compare misses, irrelevant links, failure and abstention counts, elapsed time, billable units and correction work to the local engine. The benchmark cannot certify a legal judgment or enable the production switch.

## Independent release review

The required external review is separate. For the exact candidate, first prepare a read-only diff manifest against the production parent. Exclude live data, credentials, environment exports, logs, screenshots and provider responses. The smallest useful first review covers authentication and access checks, document and scanner boundaries, decision and publication transactions, retrieval, recovery and their tests. Any external code review needs express permission for the exact private material, reviewer, retention terms and cost. A partial review cannot satisfy a requirement for the complete candidate. Do not reuse prior packet approvals.
