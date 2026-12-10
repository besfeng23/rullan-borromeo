// Compare two frozen versions using identical inputs and externally fixed labels.
// Only evaluateDetection's projection and generic flags are reused. The original
// study's ID-specific warning and direction criteria do not apply to this set.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { evaluateDetection } from './evaluate-detection.mjs';
import { analyzeOrder } from '../preview/matter-impact.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url));
const hash = (p) => createHash('sha256').update(read(p)).digest('hex');
const data = 'evaluation/december-orders.json';
const expected = '562d2c7dd917f22e5aa41dd10903dc08bb26098aa0222ec7b377fa230bee2529';
const present = (v, t) => typeof v === 'string' && v.trim() && t.includes(v);
const day = (v) =>
  /^\d{1,2} [A-Za-z]+ \d{4}$/.test(v) && Number.isFinite(Date.parse(v + ' UTC'))
    ? new Date(v + ' UTC').toISOString().slice(0, 10)
    : null;

function check(c, d) {
  if (!present(d.passage, c.text) || !c.classes.includes(d.kind)) return false;
  if (c.id === 'withdrawn-production' && /remains in force/i.test(d.passage) && !/vacated/i.test(d.passage))
    return false;
  for (const key of ['prior', 'proposed']) {
    const value = d[key];
    if (!value) continue;
    if (!present(value, d.passage) || (c[key] && !value.includes(c[key]))) return false;
    if (
      d.kind === 'date' &&
      (!c.newDate ||
        day(value) !== (key === 'proposed' ? c.newDate : c.records.find((r) => r[0] === 'date')?.[2]))
    )
      return false;
  }
  return true;
}

export function evaluateDecember(detect = analyzeOrder) {
  if (hash(data) !== expected) throw Error('The reserve labels or inputs changed.');
  const { cases } = JSON.parse(read(data));
  const rows = cases.map((c) => {
    let result;
    const start = performance.now();
    const [row] = evaluateDetection((packet) => (result = detect(packet)), [c]).rows;
    const elapsed = performance.now() - start;
    if (row.failure) result = undefined;
    const claims = result?.directions || [];
    const unsupported =
      claims.filter((d) => !check(c, d)).length +
      Number(!!result?.proposedDate && result.proposedDate !== c.newDate) +
      Number(
        !!result?.selectedWorkId &&
          (!c.newDate ||
            !c.records.some(
              ([kind], i) =>
                kind === 'date' && c.affected.includes(i) && result.selectedWorkId === 'record-' + i,
            )),
      );
    const pointsMissed = c.points.filter(
      ([phrase, i]) =>
        !result?.impacts.some(
          (r) =>
            r.id === 'record-' + i &&
            typeof r.source === 'string' &&
            r.source.toLowerCase().includes(phrase.toLowerCase()),
        ),
    );
    return {
      id: c.id,
      relevant: c.affected.length,
      unrelated: c.records.length - c.affected.length,
      flagged: row.flagged,
      missed: row.missed,
      falseFlags: row.falseFlags,
      unsupportedEvidence: row.unsupportedFindings,
      badTargets: row.unrecognizedTargets + row.duplicateFlags,
      unsupported,
      returnedDirections: claims.length,
      points: c.points.length,
      pointsMissed: pointsMissed.map(([phrase]) => phrase),
      dateRequired: !!c.newDate,
      wrongOrMissingDate: !!c.newDate && c.newDate !== row.proposedDate,
      warningRequired: !!c.warning,
      missingWarning: !!c.warning && !new RegExp(c.warning, 'i').test(result?.warnings?.join(' ') || ''),
      abstained: row.abstained,
      failedToAbstain: !!c.abstain && !row.abstained,
      noFlags: row.noFlags,
      failure: row.failure,
      milliseconds: Number(elapsed.toFixed(3)),
    };
  });
  const total = (key) =>
    rows.reduce((s, r) => s + (Array.isArray(r[key]) ? r[key].length : Number(r[key])), 0);
  const totals = Object.fromEntries(
    Object.keys(rows[0])
      .filter((k) => k !== 'id')
      .map((k) => [k, total(k)]),
  );
  totals.milliseconds = Number(totals.milliseconds.toFixed(3));
  return {
    datasetSha256: expected,
    detector: hash('preview/matter-impact.js'),
    directions: hash('preview/matter-directions.js'),
    cases: cases.length,
    found: totals.relevant - totals.missed,
    ...totals,
    flagCorrections: totals.missed + totals.falseFlags,
    providerCalls: 0,
    providerCostUSD: 0,
    lawyerMinutes: null,
    followThrough: null,
    rows,
  };
}
if (import.meta.main) console.log(JSON.stringify(evaluateDecember(), null, 2));
