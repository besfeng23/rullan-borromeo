import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { labels, measureFollowup } from "../scripts/evaluate-followup.mjs";
import { analyzeOrder } from "../preview/matter-impact.js";

test("The original follow-up scores remain separate from repeat regression checks", () => {
  const prior = JSON.parse(
    readFileSync(
      new URL("../evaluation/followup-first-pass.json", import.meta.url),
    ),
  );
  const result = measureFollowup();
  assert.equal(result.hash, prior.hash);
  assert.equal(prior.summary.supported, 10);
  assert.equal(prior.summary.missed, 7);
  for (const [i, row] of result.rows.entries()) {
    const c = labels.cases[i];
    assert.equal(row.error, undefined);
    assert.deepEqual(row.missed, [], row.id);
    assert.deepEqual(row.extra, [], row.id);
    assert.equal(row.unsupportedPairs, 0);
    if (c.date) assert.equal(row.proposedDate, c.date);
    if (c.requiresReview) assert.ok(row.warnings.length, row.id);
    if (c.incompleteSource) {
      assert.deepEqual(row.found, []);
      assert.equal(row.proposedDate, null);
    }
  }
});
test("A hearing returned to an earlier setting requires a specific uncontested direction", () => {
  const record = {
    id: "hearing",
    kind: "hearing",
    due: "2027-06-24",
    label: "Hearing",
    state: "confirmed",
  };
  const check = (text) =>
    analyzeOrder({
      text,
      detail: { cases: [{ id: "case" }], entries: [], work: [record] },
      links: [],
      releases: [],
    });
  const change = "The hearing is moved from June 24, 2027 back to June 8, 2027";
  assert.equal(check(change + ".").proposedDate, "2027-06-08");
  for (const text of [
    change + " or June 9, 2027.",
    "If the parties agree, " + change + ".",
    change + "? The request is denied.",
    "The hearing is not moved from June 24, 2027 back to June 8, 2027.",
    "The office rented the van from June 24, 2027 back to June 8, 2027.",
  ]) {
    assert.equal(check(text).proposedDate, null, text);
  }
  assert.equal(record.due, "2027-06-24");
});
