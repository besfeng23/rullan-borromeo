import { analyzeOrder } from "../preview/matter-impact.js";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const bytes = readFileSync(
    new URL("../evaluation/followup-orders.json", import.meta.url),
  ),
  hash = createHash("sha256").update(bytes).digest("hex");
if (hash !== "aa060a72ccd675f4df0c1b6a3a265be2321cdf7e2799ac9ac5676faa0790d8d2")
  throw Error("labels changed");
export const labels = JSON.parse(bytes);
export function measureFollowup() {
  const data = labels,
    rows = [];
  for (const c of data.cases) {
    const m = {
        id: "record-" + c.records.findIndex(([kind]) => kind === "brief"),
        summary: "",
      },
      entries = [],
      work = [],
      releases = [];
    c.records.forEach(([kind, t, due], i) => {
      const base = { id: "record-" + i, case_id: m.id };
      if (kind === "brief") m.summary = t;
      else if (kind === "date" || kind === "task")
        work.push({
          ...base,
          kind: kind === "date" ? "hearing" : "task",
          label: t,
          due,
          state: kind === "task" ? "open" : "confirmed",
        });
      else if (kind === "release") releases.push({ ...base, body: t });
      else entries.push({ ...base, kind, body: t });
    });
    const start = performance.now();
    try {
      const out = analyzeOrder({
        text: c.text,
        extractionIncomplete: !!c.incompleteSource,
        detail: { cases: [m], work, entries },
        releases,
        links: [],
      });
      const ms = performance.now() - start;
      const found = [
        ...new Set(
          out.impacts.map((r) =>
            c.records.findIndex(
              ([kind], i) => r.type === kind && r.id === "record-" + i,
            ),
          ),
        ),
      ];
      const missed = c.expected.filter((i) => !found.includes(i)),
        extra = found.filter((i) => !c.expected.includes(i));
      const unsupportedPairs = out.impacts.filter(
        (r) =>
          !r.source ||
          !c.text.includes(r.source) ||
          !r.excerpt ||
          !c.records[Number(r.id.slice(7))]
            .slice(1)
            .some((f) => f.includes(r.excerpt)),
      ).length;
      rows.push({
        id: c.id,
        found,
        missed,
        extra,
        ms,
        unsupportedPairs,
        proposedDate: out.proposedDate ?? null,
        warnings: out.warnings,
        directions: out.directions,
      });
    } catch (e) {
      rows.push({ id: c.id, error: e.message, missed: c.expected, extra: [] });
    }
  }
  const sum = (items, f) => items.reduce((n, r) => n + f(r), 0);
  const summary = {
    supported:
      sum(data.cases, (c) => c.expected.length) -
      sum(rows, (r) => r.missed.length),
    expected: sum(data.cases, (c) => c.expected.length),
    unrelated: sum(data.cases, (c) => c.records.length - c.expected.length),
    missed: sum(rows, (r) => r.missed.length),
    extra: sum(rows, (r) => r.extra.length),
    unsupportedPairs: sum(rows, (r) => r.unsupportedPairs ?? 0),
    failures: rows.filter((r) => r.error).length,
    elapsedMs: sum(rows, (r) => r.ms ?? 0),
    noFlags: rows.filter((r) => r.found?.length === 0).length,
    correctDate: rows.filter(
      (r, i) => data.cases[i].date && r.proposedDate === data.cases[i].date,
    ).length,
  };
  return { hash, summary, rows };
}
if (import.meta.main) console.log(JSON.stringify(measureFollowup(), null, 2));
