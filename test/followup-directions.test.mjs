import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOrder } from '../preview/matter-impact.js';

function inspect(text, fields, options = {}) {
  const entries = fields.map((body, i) => ({ id: String(i), kind: 'draft', body }));
  const packet = analyzeOrder({
    text,
    detail: { cases: [{ id: 'matter' }], entries, work: [] },
    ...options,
  });
  for (const item of packet.impacts) {
    assert.ok(text.includes(item.source));
    assert.ok(fields[Number(item.id)].includes(item.excerpt));
  }
  return packet;
}
const ids = (r) => r.impacts.map((i) => Number(i.id));

test('a conditional alternative retains the issuing role and keeps its trigger unresolved', () => {
  const text =
    'Unless the registrar certifies loss, counsel shall produce the admission register. If loss is confirmed, counsel shall instead submit a sworn explanation from the registrar.';
  const result = inspect(text, [
    'Bring the admission register.',
    'No explanation from the registrar is needed.',
    'The bookkeeper supplied an affidavit.',
    'Verify the registrar’s contact details.',
  ]);
  assert.deepEqual(ids(result), [0, 1]);
  assert.ok(result.impacts.every((r) => r.connection === 'uncertain'));
  assert.match(result.impacts[1].source, /If loss is confirmed/);
  assert.match(result.warnings.join(' '), /condition/);
});

test('a corrected caption keeps source spelling, prior identity and proposed identity distinct', () => {
  const text = 'The correct name of the respondent is Ana López, not Anna López.';
  const records = [
    'Respondent Anna López requested an extension.',
    'Cruz v. Anna López',
    'Send notice to respondent Ana López.',
    'Check the address of counsel.',
  ];
  const result = inspect(text, records);
  assert.deepEqual(ids(result), [0, 1]);
  assert.deepEqual(
    result.directions.map((d) => [d.kind, d.prior, d.proposed]),
    [['party', 'Anna López', 'Ana López']],
  );
  for (const source of [
    'Counsel alleges that ' + text,
    text.replace('is Ana López', 'might be Ana López'),
    text.replace('respondent', 'document'),
    text.replace('Anna López', 'Ana López'),
  ])
    assert.equal(
      inspect(source, records).directions.some((d) => d.kind === 'party'),
      false,
    );
});

test('an appearance waiver is confined to the named role and does not vacate a setting', () => {
  const text =
    'The directive requiring personal appearance of the corporate secretary is hereby set aside. Appearance through counsel will suffice.';
  const records = [
    'The corporate secretary must attend in person.',
    'Book transport for the corporate secretary to attend court.',
    'The corporate secretary executed a resolution in 2022.',
    'The director must attend court.',
    'The corporate secretary must attend the annual meeting.',
  ];
  const result = inspect(text, records);
  assert.deepEqual(ids(result), [0, 1]);
  assert.equal(result.proposedDate, null);
  assert.deepEqual(
    result.directions.map((d) => d.kind),
    ['obligation'],
  );
  assert.doesNotMatch(result.warnings.join(' '), /replacement date/);
  assert.deepEqual(ids(inspect('The request that ' + text, records)), []);
});

test('a changed assembly point affects operational instructions, excluding an incident history', () => {
  const text = 'The parties shall meet at the visitor entrance, not at the loading bay.';
  const result = inspect(text, [
    'Send the team a map of the loading bay.',
    'The accident occurred at the loading bay.',
    'Meet at the clinic.',
  ]);
  assert.deepEqual(ids(result), [0]);
});

test('interpreter coordination depends on the hearing, unrelated expiration and an old transcript do not', () => {
  const text = 'The hearing is moved from March 23, 2027 to March 9, 2027.';
  const result = inspect(text, [
    'Brief the interpreter before the hearing.',
    'The storage contract expires March 23, 2027.',
    'The previous hearing was held in chambers.',
    'Brief the interpreter at a staff workshop.',
  ]);
  assert.deepEqual(ids(result), [0]);
});
