import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOrder } from '../preview/matter-impact.js';

function compare(text, records) {
  const entries = records.map((body, i) => ({ id: String(i), kind: 'draft', body }));
  const result = analyzeOrder({ text, detail: { cases: [{ id: 'm' }], entries, work: [] } });
  for (const item of result.impacts) {
    assert.ok(text.includes(item.source));
    assert.ok(records[Number(item.id)].includes(item.excerpt));
  }
  return result;
}
const ids = (result) => result.impacts.map((item) => Number(item.id));

test('a joint instruction retains each review step and avoids an unrelated attachment', () => {
  const text =
    'Applicant must redact the account numbers from the access log and must append a certification.';
  const result = compare(text, [
    'Provide the unedited access log.',
    'Send a certification for the land purchase.',
    'Check the visitors log.',
  ]);
  assert.deepEqual(ids(result), [0]);
  assert.equal(result.directions.length, 2);
  assert.match(result.directions[0].review, /remove/);
  assert.match(result.directions[1].review, /attachment/);
  assert.ok(result.directions.every((d) => d.passage === text));
  assert.match(result.warnings.join(' '), /More than one/);
});

test('conditional permission requires the named instrument and never resolves the conditions', () => {
  const text =
    'If the original shipping receipt is lost and only if the owner agrees, the claimant may tender a duplicate.';
  const fields = ['We cannot replace the shipping receipt.', 'Find the owner’s parking receipt.'];
  const result = compare(text, fields);
  assert.deepEqual(ids(result), [0]);
  assert.equal(result.impacts[0].source, text);
  assert.equal(result.impacts[0].connection, 'uncertain');
  assert.equal(result.directions[0].proposed, null);
  assert.match(result.warnings.join(' '), /condition/);
  for (const prefix of ['The clerk asks whether ', 'The proposed order states that '])
    assert.deepEqual(compare(prefix + text, fields).impacts, []);
});

test('a financial purpose can identify preparations without importing unrelated equal expenses', () => {
  const result = compare('The budget for the coastal appraisal is revised from P22,000 to P19,000.', [
    'Order a bank draft for the coastal appraisal.',
    'Confirm PHP 22,000 for a vehicle appraisal.',
    'PHP 19,000 for the coastal appraisal.',
    'Check the appraisal budget of PHP 22,000.',
  ]);
  assert.deepEqual(ids(result), [0, 3]);
});

test('a partial event change flags named arrangements but never infers a replacement from a fragment', () => {
  const result = compare('The site inspection set for 3 June 2028 is postponed to [obscured].', [
    'Bring equipment for the site inspection.',
    'Safety inspection on 3 June 2028.',
    'Site inspection on 7 May 2029.',
  ]);
  assert.deepEqual(ids(result), [0]);
  assert.equal(result.proposedDate, null);
  assert.equal(result.impacts[0].connection, 'uncertain');
  assert.match(result.warnings.join(' '), /incomplete/);
});

test('caption imperatives keep identities in the correct order and flag authority for the same role only', () => {
  const result = compare('In the caption, substitute River Estates for Plains Group as respondent.', [
    'Plains Group plans to appear.',
    'Check the respondent’s signature authority.',
    'Check the petitioner’s signature authority.',
  ]);
  assert.deepEqual(ids(result), [0, 1]);
  assert.equal(result.directions[0].prior, 'Plains Group');
  assert.equal(result.directions[0].proposed, 'River Estates');
});

test('withdrawn permission and a changed delivery medium preserve both operative sentences', () => {
  const records = [
    'Write the traffic recording to a compact disc.',
    'The other tape was copied to a memory card.',
  ];
  const grant = compare(
    'The respondent is granted leave to submit the traffic recording on a compact disc.',
    records,
  );
  assert.deepEqual(ids(grant), [0]);
  assert.match(grant.directions[0].review, /permitted/);
  const text =
    'Permission to use a compact disc is withdrawn. The traffic recording must be delivered on a memory card.';
  const result = compare(text, records);
  assert.deepEqual(ids(result), [0]);
  assert.equal(result.impacts[0].source, text);
  assert.equal(result.directions.length, 2);
  assert.deepEqual(
    compare('The direction to submit the traffic recording is not withdrawn.', records).impacts,
    [],
  );
});

test('negative or contested changes cannot become instructions, even across PDF line breaks', () => {
  const records = [
    'The budget for the coastal appraisal is P22,000.',
    'Deliver the traffic recording on a compact disc.',
  ];
  for (const source of [
    ...['revised', 'adjusted', 'raised', 'lowered', 'changed'].map((v) =>
      'The budget for the coastal appraisal has not\nbeen ' + v + ' from P22,000 to P19,000.'),
    'The budget for the coastal appraisal is not revised from P22,000 to P19,000.',
    'The parties dispute whether permission is granted to submit the traffic recording on a compact disc.',
    'The parties contest the statement that leave is granted to submit the traffic recording.',
    'Permission is not\nhereby granted to submit the traffic recording.',
    'The parties dispute whether the hearing is reset from 20 March 2028 to 28 March 2028.',
    'The hearing has not\nbeen reset from 20 March 2028 to 28 March 2028.',
  ]) {
    const result = compare(source, records);
    assert.ok(result.warnings.length, source);
    assert.equal(result.proposedDate, null, source);
    assert.ok(!result.directions.some((d) => d.certainty === 'explicit' || d.proposed), source);
    assert.deepEqual(ids(result), [], source);
  }
});

test('named expenses must agree before matching the same sum and budget heading', () => {
  const result = compare('The budget for the coastal appraisal is revised from P22,000 to P19,000.', [
    'The budget for the private appraisal is P22,000.',
    'The budget for the coastal appraisal is P22,000.',
    'Budget P22,000 for an inland appraisal.',
    'Check the appraisal budget of P22,000.',
  ]);
  assert.deepEqual(ids(result), [1, 3]);
});
