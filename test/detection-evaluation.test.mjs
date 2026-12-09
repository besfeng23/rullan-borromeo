import { test } from "node:test";
import assert from "node:assert/strict";
import {
  challenge,
  datasetHash,
  reserve,
  reserveHash,
  evaluateDetection,
} from "../scripts/evaluate-detection.mjs";

test("the labelled challenge stays fixed and cannot prime the detector with answers or saved links", () => {
  assert.equal(
    datasetHash,
    "c38801838727bcc82b338e78697f14694a9c4bdc98c94433742aea68367a8273",
  );
  assert.equal(new Set(challenge.cases.map((c) => c.id)).size, 16);
  assert.equal(
    reserveHash,
    "5c9e4b25b86e9fcb6a5bc6c4b3d33235db3d5102708badfcdc3b8abaeffbb73d",
  );
  assert.equal(
    new Set([...reserve.cases, ...challenge.cases].map((c) => c.id)).size,
    24,
  );
  for (const c of [...challenge.cases, ...reserve.cases]) {
    assert.equal(new Set(c.affected).size, c.affected.length);
    assert.ok(c.affected.every((i) => Number.isInteger(i) && c.records[i]));
    assert.equal(c.records.filter((r) => r[0] === "brief").length, 1);
  }
  const seen = [];
  const report = evaluateDetection((packet) => {
    seen.push(packet);
    return { warnings: [], impacts: [] };
  });
  for (const p of seen) {
    assert.deepEqual(Object.keys(p).sort(), [
      "detail",
      "extractionIncomplete",
      "links",
      "releases",
      "text",
    ]);
    assert.deepEqual(p.links, []);
  }
  assert.equal(report.relevant, 41);
  assert.equal(report.unrelated, 32);
  assert.equal(report.missed, 41);
  assert.equal(report.abstentions, 16);
  assert.equal(report.failures, 0);
  assert.equal(report.completedFollowThrough, null);
  assert.equal(report.lawyerCorrectionMinutes, null);
});
test("blindly marking everything records false alarms and missing evidence, even with perfect coverage", () => {
  const r = evaluateDetection(({ detail, releases }) => ({
    warnings: [],
    impacts: [
      { type: "brief", id: detail.cases[0].id },
      ...detail.entries.map((e) => ({ type: e.kind, id: e.id })),
      ...releases.map((e) => ({ type: "release", id: e.id })),
      ...detail.work.map((e) => ({
        type: e.kind === "task" ? "task" : "date",
        id: e.id,
      })),
    ],
  }));
  assert.equal(r.found, 41);
  assert.equal(r.falseFlags, 32);
  assert.equal(r.unsupportedFindings, 73);
});
test("throws, unknown targets, duplicate hits and invented propositions cannot disappear from the counts", () => {
  const cases = challenge.cases.slice(0, 2);
  let index = 0;
  const report = evaluateDetection(() => {
    if (index++ === 0) throw Error("Do not echo this exception");
    return {
      warnings: [],
      proposedDate: "2099-01-01",
      impacts: [
        { id: "record-0", type: "brief" },
        { id: "record-0", type: "brief" },
        { id: "unknown", type: "release" },
      ],
      directions: [{ passage: "Fictitious text.", proposed: "new wording" }],
    };
  }, cases);
  assert.equal(report.failures, 1);
  assert.equal(report.abstentions, 0);
  assert.equal(report.duplicateFlags, 1);
  assert.equal(report.unrecognizedTargets, 1);
  assert.equal(report.found, 1);
  assert.equal(report.missed, 6);
  assert.equal(report.unsupportedPropositions, 2);
  assert.doesNotMatch(JSON.stringify(report), /Do not echo/);
});
test("real engine reports every case, abstains from choosing an ambiguous event and does not move a denied hearing", () => {
  const result = evaluateDetection();
  assert.equal(result.rows.length, 16);
  assert.equal(result.relevant, result.found + result.missed);
  const replay = evaluateDetection(undefined, reserve.cases);
  assert.equal(replay.relevant, 23);
  assert.equal(replay.unrelated, 17);
  for (const report of [result, replay]) {
    assert.equal(report.failures, 0);
    for (const row of report.rows) {
      assert.equal(
        row.unsupportedFindings,
        0,
        "Missing source or target evidence in " + row.id,
      );
      assert.equal(
        row.unsupportedPropositions,
        0,
        "Unsupported change in " + row.id,
      );
    }
    assert.equal(report.unrecognizedTargets, 0);
    assert.equal(report.duplicateFlags, 0);
  }
  for (const row of replay.rows.filter((r) =>
    ["reserve-05", "reserve-08"].includes(r.id),
  )) {
    assert.equal(row.proposedDate, null, row.id);
    assert.equal(row.warningObserved, true, row.id);
  }

  for (const id of [
    "ambiguous-hearings",
    "unchanged-request",
    "untrusted-instructions",
    "incomplete-scan",
  ]) {
    const row = result.rows.find((r) => r.id === id);
    assert.equal(row.unsupportedPropositions, 0, id);
  }
  for (const id of ["amendment-1", "amendment-2"]) {
    const row = result.rows.find((r) => r.id === id);
    assert.equal(row.proposedDate, row.expectedDate, id);
  }
});
test("a real quotation can still assert the wrong party, obligation or direction of change", () => {
  const bad = [
    ["party-substitution", "party", "Maple Lantern Inc.", "is"],
    ["document-form", "party", "a photocopy", "Respondent"],
    ["revised-bond", "amount", "PHP 95,000", "PHP 180,000"],
  ];
  for (const [id, kind, prior, proposed] of bad) {
    const c = challenge.cases.find((item) => item.id === id);
    const report = evaluateDetection(
      ({ text }) => ({
        warnings: [],
        impacts: [],
        directions: [
          { kind, prior, proposed, passage: text, certainty: "explicit" },
        ],
      }),
      [c],
    );
    assert.equal(report.unsupportedPropositions, 1, id);
  }
});
