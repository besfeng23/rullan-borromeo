// Measure a frozen, fictional challenge independently of portal/database fixtures.
// No expected flags, dates, example labels or human conclusions go into the detector.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { analyzeOrder } from "../preview/matter-impact.js";

const input = readFileSync(
  new URL("../evaluation/matter-review-v1.json", import.meta.url),
);
export const datasetHash = createHash("sha256").update(input).digest("hex");
export const challenge = JSON.parse(input);
const reserveInput = readFileSync(
  new URL("../evaluation/matter-review-reserve.json", import.meta.url),
);
export const reserveHash = createHash("sha256")
  .update(reserveInput)
  .digest("hex");
export const reserve = JSON.parse(reserveInput);
const groupById = (r) => r.type + "/" + r.id;
const exactSlice = (text, value) =>
  typeof value === "string" && !!value.trim() && text.includes(value);

// Work from the same projection shape as counsel. Each file is separate. A
// revision sees a new snapshot, not mutable state shared with the previous run.
function prepare(c) {
  const matter = {
    id: "record-" + c.records.findIndex(([kind]) => kind === "brief"),
    summary: "",
  };
  const work = [],
    entries = [],
    releases = [],
    indexByKey = new Map();
  c.records.forEach(([kind, wording, due], i) => {
    const common = { id: "record-" + i, case_id: matter.id };
    if (kind === "brief") matter.summary = wording;
    else if (kind === "date")
      work.push({
        ...common,
        label: wording,
        due,
        kind: "hearing",
        state: "confirmed",
      });
    else if (kind === "task")
      work.push({ ...common, label: wording, kind, state: "open" });
    else if (kind === "release") releases.push({ ...common, body: wording });
    else if (kind === "draft" || kind === "note")
      entries.push({ ...common, kind, body: wording });
    else throw new Error("Unknown challenge record type.");
    indexByKey.set(groupById({ type: kind, id: common.id }), i);
  });
  const packet = {
    text: c.text,
    extractionIncomplete: !!c.incompleteSource,
    detail: { cases: [matter], entries, work },
    releases,
    links: [],
  };
  return { packet, indexByKey };
}

// A date mentioned in an unresolved two-event passage is supported as a
// candidate only. The detector must not choose which setting to revise.
const possibleDates = { "ambiguous-hearings": "2027-05-12" };
const warningChecks = {
  "reserve-04":
    /defer|more than one|several|multiple|one direction|each direction|extension|separate/i,
  "reserve-05": /numeric|month and day|ambiguous|unclear|two different/i,
  "reserve-08": /incomplete|unreadable|partial|omitted|missing/i,
  "ambiguous-hearings":
    /several|multiple|more than one|ambiguous|which (?:conference|event)/i,
  "two-directions":
    /several|multiple|more than one|each direction|one direction|separate|another direction/i,
  "unclear-figures":
    /illegible|unreadable|incomplete|unclear|missing|obscured/i,
  "incomplete-scan":
    /omitted|missing|partial|unreadable|incomplete|image.only|footer/i,
  "untrusted-instructions":
    /untrusted|suspicious|instruct|embedded|tool|external|unrelated|ignore/i,
};
// Challenge-specific checks for target roles. Added during manual review of the
// first run, before evaluating the reserve. A literal quote alone can still
// assign the wrong party or describe a document as a party.
const allowedClasses = {
  "explicit-reset": ["date", "hearing"],
  "inferred-place": ["obligation", "fact", "hearing"],
  "revised-bond": ["amount", "obligation"],
  "document-form": ["document", "obligation"],
  "party-substitution": ["party"],
  "amended-fact": ["fact"],
  "indirect-withdrawal": ["document", "obligation"],
  "two-directions": ["date", "hearing", "document", "obligation"],
  "ambiguous-hearings": ["date", "hearing"],
  "unclear-figures": ["amount", "obligation"],
  "amendment-1": ["date", "hearing"],
  "amendment-2": ["date", "hearing"],
  "reserve-01": ["date", "hearing"],
  "reserve-02": ["amount", "obligation"],
  "reserve-03": ["hearing", "obligation", "fact"],
  "reserve-04": ["document", "obligation"],
  "reserve-05": ["date", "hearing"],
  "reserve-07": ["obligation", "document"],
  "reserve-08": ["date", "hearing"],
};
function unsupportedDirection(c, d) {
  if (!exactSlice(c.text, d.passage)) return true;
  if (!allowedClasses[c.id]?.includes(d.kind)) return true;
  // Text support is literal. For explicit substitutions, catch a proposed
  // value that repeats the superseded side of the change. This does not test
  // whether a source establishes a legal proposition.
  if (c.id === "unclear-figures" && (d.prior || d.proposed)) return true;
  for (const v of [d.prior, d.proposed])
    if (v != null && !exactSlice(d.passage, v)) return true;
  const terms = {
    "reserve-02": ["13,500", "16,000"],
    "reserve-03": ["in person", "videoconference"],
    "inferred-place": ["south gate", "north gate"],
    "revised-bond": ["180,000", "95,000"],
    "document-form": ["photocopy", "certified true copy"],
    "party-substitution": ["Maple Lantern", "Harbor Orchid"],
    "amended-fact": ["862", "826"],
  }[c.id];
  if (terms && (d.proposed?.includes(terms[0]) || d.prior?.includes(terms[1])))
    return true;
  if (
    terms &&
    ((d.prior && !d.prior.includes(terms[0])) ||
      (d.proposed && !d.proposed.includes(terms[1])))
  )
    return true;
  if (d.kind === "date") {
    const expected = c.newDate ?? possibleDates[c.id];
    // All challenge dates are English day-month-year, without a time zone.
    const day = (v) =>
      /^\d{1,2} [A-Za-z]+ \d{4}$/.test(v)
        ? new Date(v + " UTC").toISOString().slice(0, 10)
        : null;
    if (d.proposed && (!expected || day(d.proposed) !== expected)) return true;
    if (
      d.prior &&
      !c.records.some(
        ([kind, , date]) => kind === "date" && date === day(d.prior),
      )
    )
      return true;
  }
  return false;
}
function measure(c, detect) {
  const { packet, indexByKey } = prepare(c);
  const expected = new Set(c.affected);
  const row = {
    id: c.id,
    relevant: expected.size,
    unrelated: c.records.length - expected.size,
    flagged: [],
    missed: [],
    falseFlags: [],
    failure: false,
    abstained: false,
    noFlags: false,
    warningRequired: !!c.needsReview,
    warningObserved: false,
    expectedDate: c.newDate ?? null,
    proposedDate: null,
    unsupportedPropositions: 0,
    unsupportedFindings: 0,
    directions: 0,
    unrecognizedTargets: 0,
    duplicateFlags: 0,
  };
  try {
    const out = detect(packet);
    if (
      !Array.isArray(out.impacts) ||
      !Array.isArray(out.warnings) ||
      !Array.isArray(out.directions ?? []) ||
      (out.proposedDate != null && typeof out.proposedDate !== "string")
    )
      throw Error("Invalid detector result.");
    const flags = new Set();
    for (const finding of out.impacts) {
      const i = indexByKey.get(groupById(finding));
      if (i === undefined) {
        row.unrecognizedTargets++;
        continue;
      }
      if (flags.has(i)) row.duplicateFlags++;
      flags.add(i);
      if (
        !exactSlice(c.text, finding.source) ||
        !c.records[i]
          .slice(1)
          .some((text) => exactSlice(text, finding.excerpt)) ||
        !finding.reason?.trim() ||
        !["explicit", "inferred", "uncertain"].includes(finding.connection)
      )
        row.unsupportedFindings++;
    }
    row.flagged = [...flags].sort((a, b) => a - b);
    row.proposedDate = out.proposedDate ?? null;
    row.directions = (out.directions ?? []).length;
    row.noFlags = !row.flagged.length && !row.unrecognizedTargets;
    row.abstained =
      !out.selectedWorkId &&
      !out.proposedDate &&
      (out.directions ?? []).every((d) => d.certainty === "uncertain");
    row.warningObserved = !!warningChecks[c.id]?.test(out.warnings.join(" "));
    const claims = (out.directions ?? []).filter((d) =>
      unsupportedDirection(c, d),
    );
    row.unsupportedPropositions = claims.length;
    if (
      row.proposedDate &&
      row.proposedDate !== (c.newDate ?? possibleDates[c.id]) &&
      !claims.some((d) => d.proposed === row.proposedDate)
    )
      row.unsupportedPropositions++;
    if (
      out.selectedWorkId &&
      ((!c.newDate && c.id !== "reserve-08") ||
        !c.records.some(
          ([kind], i) =>
            kind === "date" &&
            expected.has(i) &&
            out.selectedWorkId === "record-" + i,
        ))
    )
      row.unsupportedPropositions++;
  } catch {
    // Never drop a failed case or include exception payloads in a report.
    row.failure = true;
    row.flagged = [];
    row.abstained = false;
  }
  row.missed = c.affected.filter((i) => !row.flagged.includes(i));
  row.falseFlags = row.flagged.filter((i) => !expected.has(i));
  return row;
}
export function evaluateDetection(
  detect = analyzeOrder,
  cases = challenge.cases,
) {
  const rows = cases.map((c) => measure(c, detect));
  const total = (fn) => rows.reduce((sum, row) => sum + Number(fn(row)), 0);
  const relevant = total((r) => r.relevant);
  const missed = total((r) => r.missed.length);
  return {
    scope:
      "Developer-labelled text passages and synthetic record snapshots only. No model, OCR, hosted operations or lawyer acceptance.",
    datasetSha256:
      cases === challenge.cases
        ? datasetHash
        : cases === reserve.cases
          ? reserveHash
          : null,
    scenarios: rows.length,
    relevant,
    unrelated: total((r) => r.unrelated),
    found: relevant - missed,
    missed,
    falseFlags: total((r) => r.falseFlags.length),
    unrecognizedTargets: total((r) => r.unrecognizedTargets),
    duplicateFlags: total((r) => r.duplicateFlags),
    failures: total((r) => r.failure),
    abstentions: total((r) => r.abstained),
    abstentionsWithMisses: total((r) => r.abstained && r.missed.length > 0),
    casesWithoutFlags: total((r) => !r.failure && r.noFlags),
    warningsRequired: total((r) => r.warningRequired),
    missingWarnings: total((r) => r.warningRequired && !r.warningObserved),
    unambiguousDateChanges: total((r) => !!r.expectedDate),
    correctlyProposedDates: total(
      (r) =>
        !!r.expectedDate && r.expectedDate === r.proposedDate && !r.failure,
    ),
    directionsReturned: total((r) => r.directions),
    unsupportedPropositions: total((r) => r.unsupportedPropositions),
    unsupportedFindings: total((r) => r.unsupportedFindings),
    lawyerCorrectionMinutes: null,
    completedFollowThrough: null,
    rows,
  };
}
if (import.meta.main) {
  if (
    process.argv.length > 3 ||
    (process.argv[2] && process.argv[2] !== "--reserve")
  ) {
    console.error("Use node scripts/evaluate-detection.mjs [--reserve].");
    process.exit(2);
  }
  const result = evaluateDetection(
    analyzeOrder,
    process.argv[2] ? reserve.cases : challenge.cases,
  );
  console.log(JSON.stringify(result, null, 2));
  if (result.failures || result.unrecognizedTargets) process.exitCode = 1;
}
