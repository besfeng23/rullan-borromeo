import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluatePilot } from "../scripts/evaluate-pilot.mjs";

const methods = ["existing", "alternative", "calibugan"];
function observation() {
  const attempt = {
    completed: true,
    elapsedMinutes: 9,
    effortMinutes: 11,
    unbillableMinutes: 2,
    corrections: 1,
    duplicateEntries: 0,
    duplicateUploads: 0,
    missed: 0,
    falseFlags: 0,
    processingCentavos: 20,
    supportCentavos: 80,
    correctionMinutes: 3,
    propositionsChecked: 4,
    unsupportedPropositions: 1,
    assigneeConfirmed: 2,
    ownerConfirmed: 1,
    assessment: "reviewed",
    coached: false,
  };
  const row = (n) => ({
    sequence: n,
    affected: 2,
    unaffected: 1,
    actionsRequired: 2,
    ...Object.fromEntries(methods.map((m) => [m, { ...attempt }])),
  });
  return {
    version: 2,
    scenarios: [row(1), row(2), row(3)],
    returnUse: Object.fromEntries(
      methods.map((m) => [
        m,
        {
          eligibleUsers: 2,
          returningUsers: 1,
          independentReturners: 0,
          repeatSessions: 1,
        },
      ]),
    ),
    buyer: {
      monthlyPriceCentavos: null,
      response: "not_asked",
      agreementSigned: null,
      activated: false,
      paymentCollected: null,
    },
  };
}
test("a confirmed action, a report, completed work and independent use are different observations", () => {
  const p = observation();
  Object.assign(p.scenarios[1].calibugan, {
    ownerConfirmed: 2,
    coached: true,
    assessment: "abstained",
  });
  Object.assign(p.scenarios[2].calibugan, { ownerConfirmed: 2 });
  p.scenarios[2].alternative.completed = false;
  p.scenarios[2].alternative.assessment = "failed";
  const result = evaluatePilot(p);
  assert.equal(result.completedByAll, 2);
  assert.equal(result.independentFollowThrough.completedByAll, 0);
  assert.equal(
    result.independentFollowThrough.medianCalibuganMinusBaseline.existing
      .effortMinutes,
    null,
  );
  assert.equal(
    result.medianCalibuganMinusBaseline.existing.correctionMinutes,
    0,
  );
  assert.equal(result.results.calibugan.completed, 3);
  assert.deepEqual(result.results.calibugan.review, {
    totalEffortMinutes: 33,
    correctionMinutes: 9,
    propositionsChecked: 12,
    unsupportedPropositions: 3,
    unsupportedRate: 0.25,
    abstained: 1,
    failed: 0,
    coached: 1,
    actionsRequired: 6,
    assigneeConfirmed: 6,
    ownerConfirmed: 5,
    outstanding: 1,
    followThroughRate: 0.8333,
    independentlyCompleted: 1,
  });
  assert.equal(result.results.alternative.review.failed, 1);
  assert.equal(result.results.alternative.totalCentavos, 300);
  assert.deepEqual(result.buyer, p.buyer);
});
test("an unavailable alternative contributes neither a zero nor a fabricated comparison", () => {
  const p = observation();
  delete p.returnUse.alternative;
  assert.throws(() => evaluatePilot(p), /Invalid anonymous/);
  for (const s of p.scenarios) {
    delete s.alternative;
    s.actionsRequired = 0;
    for (const m of ["existing", "calibugan"]) {
      s[m].propositionsChecked = s[m].unsupportedPropositions = 0;
      s[m].assigneeConfirmed = s[m].ownerConfirmed = 0;
    }
  }
  const r = evaluatePilot(p);
  assert.deepEqual(r.comparisonMethods, ["existing", "calibugan"]);
  assert.deepEqual(Object.keys(r.medianCalibuganMinusBaseline), ["existing"]);
  assert.equal(r.results.alternative, undefined);
  assert.equal(r.independentFollowThrough.completedByAll, 3);
  assert.equal(
    r.independentFollowThrough.medianCalibuganMinusBaseline.existing
      .effortMinutes,
    0,
  );
  assert.equal(r.results.calibugan.review.followThroughRate, null);
  assert.equal(r.results.calibugan.review.unsupportedRate, null);
});
test("pilot rejects impossible follow-through, private notes and invented commercial states", () => {
  for (const change of [
    (p) => (p.scenarios[0].calibugan.ownerConfirmed = 3),
    (p) => (p.scenarios[1].alternative.assigneeConfirmed = 3),
    (p) => (p.scenarios[2].existing.correctionMinutes = 45),
    (p) => (p.scenarios[1].existing.unsupportedPropositions = 10),
    (p) => (p.scenarios[0].calibugan.assessment = "PRIVATE"),
    (p) => (p.scenarios[2].existing.coached = 0),
    (p) => (p.buyer.activated = "Yes"),
    (p) => (p.buyer.contract = "PRIVATE"),
    (p) => (p.scenarios[0].alternative.notes = "PRIVATE"),
  ]) {
    const p = observation();
    change(p);
    assert.throws(() => evaluatePilot(p), /Invalid anonymous/);
  }
});
test("published v2 starter file distinguishes support from buyer evidence", async () => {
  const { readFile } = await import("node:fs/promises");
  const data = JSON.parse(
    await readFile(
      new URL("../evaluation/synthetic-pilot-v2.json", import.meta.url),
    ),
  );
  const report = evaluatePilot(data);
  assert.equal(report.completedByAll, 1);
  assert.equal(report.results.calibugan.review.independentlyCompleted, 1);
  assert.equal(report.results.calibugan.review.outstanding, 1);
  assert.equal(report.buyer.agreementSigned, null);
  assert.equal(report.buyer.paymentCollected, null);
});
