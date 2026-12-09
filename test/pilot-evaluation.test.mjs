import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { evaluatePilot } from "../scripts/evaluate-pilot.mjs";

const row = (n, completed = true) => ({
  completed,
  elapsedMinutes: n,
  effortMinutes: n + 4,
  unbillableMinutes: 5,
  corrections: 1,
  duplicateEntries: 1,
  duplicateUploads: 0,
  missed: 1,
  falseFlags: 2,
  processingCentavos: 125,
  supportCentavos: 75,
});
const use = () => ({
  eligibleUsers: 5,
  returningUsers: 3,
  independentReturners: 2,
  repeatSessions: 7,
});
function sample() {
  return {
    version: 1,
    scenarios: [
      {
        sequence: 1,
        affected: 4,
        unaffected: 10,
        existing: row(20),
        alternative: row(30),
        calibugan: row(40),
      },
      {
        sequence: 2,
        affected: 3,
        unaffected: 10,
        existing: row(80),
        alternative: row(60),
        calibugan: row(35),
      },
      {
        sequence: 3,
        affected: 3,
        unaffected: 10,
        existing: row(105),
        alternative: row(99),
        calibugan: row(20, false),
      },
    ],
    returnUse: { existing: use(), alternative: use(), calibugan: use() },
    buyer: { monthlyPriceCentavos: null, response: "not_asked" },
  };
}
test("pilot comparison uses matched completions and charges unfinished work to total costs", () => {
  const report = evaluatePilot(sample()),
    c = report.results.calibugan;
  assert.equal(report.completedByAll, 2);
  assert.equal(report.excludedFromTimeComparison, 1);
  assert.equal(c.matchedMedians.elapsedMinutes, 37.5);
  assert.equal(
    report.medianCalibuganMinusBaseline.existing.elapsedMinutes,
    -12.5,
  );
  assert.equal(c.completed, 2);
  assert.equal(c.unfinished, 1);
  assert.equal(c.totalCentavos, 600);
  assert.equal(c.centavosPerCompletion, 300);
  assert.equal(c.totalUnbillableMinutes, 15);
  assert.equal(c.missed, 3);
  assert.equal(c.falseFlags, 6);
  assert.equal(c.recall, 0.7);
  assert.equal(c.precision, 0.5385);
  assert.equal(c.falsePositiveRate, 0.2);
  assert.equal(c.independentReturnRate, 0.4);
  assert.equal(c.returnRate, 0.6);
  assert.equal(c.repeatSessions, 7);
  assert.equal(report.buyer.response, "not_asked");
});
test("no completion, eligible returner or impact denominator is reported as unknown", () => {
  const pilot = sample();
  pilot.scenarios = [pilot.scenarios[2]];
  const s = pilot.scenarios[0];
  s.affected = s.unaffected = 0;
  for (const method of Object.keys(pilot.returnUse)) {
    s[method].missed = s[method].falseFlags = 0;
    for (const key of Object.keys(pilot.returnUse[method]))
      pilot.returnUse[method][key] = 0;
  }
  pilot.buyer = { monthlyPriceCentavos: 50000, response: "no" };
  const result = evaluatePilot(pilot);
  assert.equal(result.buyer.response, "no");
  const c = result.results.calibugan;
  assert.equal(c.centavosPerCompletion, null);
  assert.equal(c.matchedMedians.effortMinutes, null);
  for (const key of [
    "precision",
    "recall",
    "falsePositiveRate",
    "independentReturnRate",
    "returnRate",
  ])
    assert.equal(c[key], null);
  assert.equal(
    result.medianCalibuganMinusBaseline.alternative.elapsedMinutes,
    null,
  );
});
test("missing comparators, impossible counts, private fields and malformed inputs are rejected", () => {
  for (const mutate of [
    (p) => {
      delete p.scenarios[0].existing;
    },
    (p) => {
      p.scenarios[1].sequence = 1;
    },
    (p) => {
      p.scenarios[0].alternative.missed = 12;
    },
    (p) => {
      p.scenarios[0].existing.falseFlags = 100;
    },
    (p) => {
      p.scenarios[0].existing.unbillableMinutes = 1000;
    },
    (p) => {
      p.scenarios[0].existing.effortMinutes = "10";
    },
    (p) => {
      p.scenarios[0].existing.processingCentavos = -1;
    },
    (p) => {
      p.returnUse.existing.independentReturners = 10;
    },
    (p) => {
      p.buyer.response = "yes";
    },
    (p) => {
      p.scenarios[0].calibugan.case = "PRIVATE";
    },
    (p) => {
      p.buyer.email = "PRIVATE";
    },
  ]) {
    const input = sample();
    mutate(input);
    assert.throws(() => evaluatePilot(input), /Invalid anonymous/);
  }
  const cli = (input) =>
    spawnSync(process.execPath, ["scripts/evaluate-pilot.mjs"], {
      encoding: "utf8",
      input,
    });
  const bad = cli('{"email":"PRIVATE"}');
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
  assert.doesNotMatch(bad.stderr, /PRIVATE/);
  assert.equal(
    JSON.parse(cli(JSON.stringify(sample())).stdout).completedByAll,
    2,
  );
});
