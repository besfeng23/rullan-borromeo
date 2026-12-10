import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateDecember } from '../scripts/evaluate-december.mjs';
import { analyzeOrder } from '../preview/matter-impact.js';

test('December reserve keeps the original misses and separately checks the repaired comparisons', () => {
  const before = JSON.parse(
    readFileSync(new URL('../evaluation/december-first-pass.json', import.meta.url)),
  );
  const replay = evaluateDecember();
  assert.equal(replay.datasetSha256, before.datasetSha256);
  assert.deepEqual([before.found, before.missed, before.falseFlags, before.pointsMissed], [21, 5, 2, 3]);
  assert.deepEqual([replay.cases, replay.relevant, replay.unrelated, replay.points], [11, 26, 17, 11]);
  for (const row of replay.rows) {
    assert.deepEqual(row.missed, [], row.id);
    assert.deepEqual(row.falseFlags, [], row.id);
    assert.deepEqual(row.pointsMissed, [], row.id);
    assert.ok(!row.unsupported && !row.unsupportedEvidence && !row.badTargets, row.id);
    assert.ok(
      !row.failure && !row.missingWarning && !row.wrongOrMissingDate && !row.failedToAbstain,
      row.id,
    );
  }
  assert.equal(replay.lawyerMinutes, null);
  assert.equal(replay.followThrough, null);
});

test('an unresolved condition cannot propose a replacement date or select a matching event', () => {
  for (const text of [
    'Unless the report arrives, the hearing is moved from 7 March 2028 to 18 May 2028.',
    'The hearing is moved from 7 March 2028 to 18 May 2028 if the inspection is completed.',
  ]) {
    const result = analyzeOrder({
      text,
      detail: {
        cases: [{ id: 'c' }],
        entries: [],
        work: [
          { id: 'h', kind: 'hearing', state: 'confirmed', label: 'Inspection hearing', due: '2028-03-07' },
        ],
      },
    });
    assert.equal(result.selectedWorkId, null);
    assert.equal(result.proposedDate, null);
    assert.match(result.warnings.join(' '), /condition/);
    assert.ok(result.directions.every((d) => d.certainty === 'uncertain'));
  }
});

test('a second condition for a different actor cannot be folded into the first quotation', () => {
  const first = 'Unless excused, the respondent shall file a tax declaration.';
  const other = 'If available, the applicant shall file a medical report instead.';
  const result = analyzeOrder({
    text: first + ' ' + other,
    detail: {
      cases: [{ id: 'c', summary: 'Respondent must produce a tax declaration.' }],
      work: [],
      entries: [],
    },
  });
  assert.equal(result.impacts.length, 1);
  assert.equal(result.impacts[0].source, first);
  assert.equal(result.impacts[0].connection, 'uncertain');
});

test('a change in conference mode alone does not establish a change to unrelated testimony', () => {
  const result = analyzeOrder({
    text: 'The witness conference will proceed by videoconference instead of in person.',
    detail: {
      cases: [{ id: 'c' }],
      work: [{ id: 't', kind: 'task', label: 'Prepare insurance witness testimony.' }],
      entries: [],
    },
  });
  assert.deepEqual(result.impacts, []);
});

test('unavailable detection counts every labelled record as missed and keeps failures separate', () => {
  const failed = evaluateDecember(() => {
    throw Error('Synthetic failure');
  });
  assert.equal(failed.failure, 11);
  assert.equal(failed.missed, 26);
  assert.equal(failed.abstained, 0);
  assert.equal(failed.pointsMissed, 11);
});

test('a historical review and a still-pending instruction in the same record retain the filing check', () => {
  const result = analyzeOrder({
    text: 'The requirement to produce the original ledger is withdrawn.',
    detail: {
      cases: [
        { id: 'c', summary: 'The expert reviewed the ledger last year. We must still bring it to court.' },
      ],
      work: [],
      entries: [{ kind: 'note', id: 'n', body: 'The expert examined the ledger last year.' }],
    },
  });
  assert.deepEqual(
    result.impacts.map((r) => r.id),
    ['c'],
  );
});

test('an overview of two settings remains visible while counsel identifies the affected one', () => {
  const result = analyzeOrder({
    text: 'The conference on 15 July 2027 is moved to 16 July 2027.',
    detail: {
      cases: [{ id: 'c', summary: 'Two conferences are listed.' }],
      entries: [],
      work: ['Early', 'Late'].map((id) => ({
        id,
        kind: 'hearing',
        label: id + ' conference',
        due: '2027-07-15',
        state: 'confirmed',
      })),
    },
  });
  assert.equal(result.selectedWorkId, null);
  assert.deepEqual(result.impacts.map((r) => r.id).sort(), ['Early', 'Late', 'c']);
  assert.ok(result.impacts.every((r) => r.connection === 'uncertain'));
});

test('an adjacent rejected copy and original requirement flag possible exhibit work without assuming inclusion', () => {
  const text =
    'The photocopy of the deed is insufficient. Counsel shall lodge the original signed instrument for inspection.';
  const detail = {
    cases: [{ id: 'c', summary: 'A contract was once mentioned in a deposition.' }],
    work: [
      {
        id: 'prep',
        kind: 'task',
        label: 'Prepare exhibits',
        source: 'For the hearing on 14 January 2027.',
      },
      { id: 'other', kind: 'task', label: 'Prepare exhibits', source: 'Only medical receipts.' },
      { id: 'specific', kind: 'task', label: 'Prepare exhibits for the valuation report.' },
    ],
    entries: [
      {
        id: 'd',
        kind: 'draft',
        title: 'Exhibit inventory',
        body: 'Tender the reproduction of the conveyance in lieu of bringing the executed deed.',
      },
      {
        id: 'unrelated',
        kind: 'draft',
        title: 'Exhibit inventory',
        body: 'Attach a copy of the insurance contract.',
      },
    ],
  };
  const result = analyzeOrder({ text, detail });
  assert.deepEqual(result.impacts.map((r) => r.id).sort(), ['d', 'prep']);
  assert.ok(result.impacts.every((r) => r.source === text && r.connection === 'uncertain'));
  for (const passage of [
    text.replace('Counsel shall', 'Counsel need not'),
    text.replace('Counsel shall', 'Counsel requests leave to'),
    text.replace('Counsel shall', 'A new issue follows. Counsel shall'),
    text.replace('Counsel shall', 'If directed, counsel shall'),
  ])
    assert.deepEqual(analyzeOrder({ text: passage, detail }).impacts, []);
});
