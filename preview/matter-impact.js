import {
  contestedChange,
  pendingRuling,
  conditional,
  screenSource,
  directionsFor,
  prepareComparison,
  incidentalDate,
} from './matter-directions.js';

// Advisory only. All inputs must already be authorized for the operator.
// Recompute from the current matter before saving. A match never changes a record.
const months = [
  ['january', 'jan', 'enero'],
  ['february', 'feb', 'pebrero'],
  ['march', 'mar', 'marso'],
  ['april', 'apr', 'abril'],
  ['may', 'mayo'],
  ['june', 'jun', 'hunyo'],
  ['july', 'jul', 'hulyo'],
  ['august', 'aug', 'agosto'],
  ['september', 'sep', 'sept', 'setyembre'],
  ['october', 'oct', 'oktubre'],
  ['november', 'nov', 'nobyembre'],
  ['december', 'dec', 'disyembre'],
];
const monthNumber = new Map(months.flatMap((names, index) => names.map((name) => [name, index + 1])));
const monthWord = '(' + months.flat().join('|') + ')\\.?';
const dayWord = '(?:ika[- ]?)?(\\d{1,2})(?:st|nd|rd|th)?';
const separator = '(?:\\s{1,8}|-)';
const yearWord = '(?:,?\\s{1,8}|-)(\\d{4})';
const datePattern = new RegExp(
  '(?<![\\p{L}\\d])(?:' +
    '(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})|' +
    '(\\d{1,2})([-/.])(\\d{1,2})\\6(\\d{4})|' +
    monthWord +
    separator +
    dayWord +
    yearWord +
    '|' +
    dayWord +
    separator +
    '(?:(?:ng|of)\\s{1,8})?' +
    monthWord +
    yearWord +
    ')(?![\\p{L}\\d])',
  'giu',
);
const asText = (value) => (typeof value === 'string' ? value : '');
const list = (value) =>
  Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
const pad = (number) => String(number).padStart(2, '0');
function calendar(year, month, day) {
  if (!(year >= 1000 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  const iso = year + '-' + pad(month) + '-' + pad(day);
  return new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) === iso ? iso : null;
}
function validISO(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(asText(date)) ? calendar(...date.split('-').map(Number)) : null;
}
function* findDates(text, warnings) {
  for (const match of text.matchAll(datePattern)) {
    let date;
    if (match[1]) date = calendar(+match[1], +match[3], +match[4]);
    else if (match[5]) {
      const a = +match[5],
        b = +match[7];
      if (a !== b && a >= 1 && b >= 1 && a <= 12 && b <= 12) {
        warnings?.add(
          'A numeric date could mean two different days. Verify the month and day on the original.',
        );
        continue;
      }
      date = calendar(+match[8], a > 12 ? b : a, a > 12 ? a : b);
    } else {
      date = match[9]
        ? calendar(+match[11], monthNumber.get(match[9].toLowerCase()), +match[10])
        : calendar(+match[14], monthNumber.get(match[13].toLowerCase()), +match[12]);
    }
    if (!date) {
      warnings?.add('An invalid calendar date appears in the passage. Check the original.');
      continue;
    }
    yield { date, index: match.index, end: match.index + match[0].length };
  }
}

// Do not match "CV-12" inside "CV-123", "A-CV-12" or "CV-12/4".
// Matter names, filenames, and party names never determine the association.
export function suggestMatter(text, cases) {
  const haystack = asText(text).toUpperCase().replace(/\s+/gu, ' ');
  const identifiers = new Set();
  const dateSpans = [...findDates(haystack)];
  for (const item of list(cases)) {
    const ref = asText(item.file_ref).trim().toUpperCase().replace(/\s+/gu, ' ');
    if (!item.id || !ref || !/[\p{L}\d]/u.test(ref)) continue;
    const pattern = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundary = '[\\p{L}\\p{N}_/\\-]';
    const matcher = new RegExp(
      '(?<!' + boundary + ')(?<![0-9]\\.)' + pattern + '(?!' + boundary + '|\\.[0-9])',
      'gu',
    );
    for (const hit of haystack.matchAll(matcher)) {
      // Short numeric references often occur as a day or year in an order.
      if (dateSpans.some((date) => hit.index >= date.index && hit.index < date.end)) continue;
      identifiers.add(item.id);
      break;
    }
    if (identifiers.size > 1)
      return {
        caseId: null,
        reason: 'Several matter references match. Compare the original and choose the correct matter.',
      };
  }
  if (!identifiers.size)
    return {
      caseId: null,
      reason:
        'No exact file reference matched. Check the case number and parties before choosing a matter.',
    };
  return {
    caseId: [...identifiers][0],
    reason: 'One file reference matched the available matters. Verify the case number and parties.',
  };
}

const change =
  /\b(?:re[- ]?schedul(?:e|ed)|mov(?:e|ed)|postpon(?:e|ed)|transferred|deferred|advanced|re[- ]?set|extended|rebooked|now set|new (?:hearing )?date|ilipat|inilipat|itinakda)\b/i;
const event =
  /\b(?:hearing|trial|conference|arraignment|mediation|appearance|appointment|deadline|pagdinig)\b/i;
const beforeOld =
  /\b(?:from|originally (?:set|scheduled)(?: (?:for|on))?|previously (?:set|scheduled)(?: (?:for|on))?|dating)\s*[:,-]?\s*$/i;
const unrelated =
  /\b(?:order|notice|service|served|dated|issued|received|receipt|signed|filed)\s*(?:on|of|dated)?\s*[:,-]?\s*$/i;
const disputed =
  /\b(?:not (?:yet |been |hereby |be ){0,3}(?:reset|moved|rescheduled|postponed|extended)|denied|denies|not granted|disapproved|cancelled|canceled|vacated|will not|shall not|request(?:s|ed)? to|motion to|propos(?:al|ed)|recommend(?:s|ed)?|if granted|tentative(?:ly)?|subject to approval)\b/i;
const connector = /(?:\b(?:to|for|on|until|sa|bilang)\b\s*|[:–—-]\s*)$/i;
const unique = (rows) => [...new Set(rows)];
const sentence = /(?:[.!?](?=\s+[A-Z])|[;\n])/g;
function span(text, start, end, width) {
  let from = Math.max(0, start - Math.max(0, Math.floor((width - (end - start)) / 2)));
  let to = Math.min(text.length, from + width);
  from = Math.max(0, to - width);
  if (from && /[\uDC00-\uDFFF]/.test(text[from])) from++;
  if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1])) to--;
  return text.slice(from, to).trim();
}
function detectReset(text, dates, warnings) {
  const pairs = [];
  const disputedOrder = disputed.test(text) || contestedChange.test(text);
  if (disputedOrder)
    warnings.add(
      'The wording may describe a request, cancellation or disputed change. Confirm the operative direction yourself.',
    );
  for (let i = 0; i < dates.length; i++) {
    const row = dates[i],
      previous = dates[i - 1];
    const previousClose = previous && row.index - previous.end < 150;
    const prefix = text.slice(Math.max(0, row.index - 165, previous?.end || 0), row.index);
    const before = previousClose
      ? text.slice(Math.max(0, previous.index - 155, dates[i - 2]?.end || 0), previous.index)
      : '';
    const between = prefix.trim().replace(/^[,]\s*/, '');
    if (unrelated.test(prefix)) continue;
    const oldPhrase = beforeOld.test(before);
    const newPhrase =
      change.test(prefix) &&
      (connector.test(prefix) ||
        /\b(?:new (?:hearing )?date|reset|rescheduled)\s*(?:is\s*)?$/i.test(prefix));
    const transition =
      previousClose &&
      !/[;!?]|[.]\s+\p{L}/u.test(prefix) &&
      !unrelated.test(before) &&
      ((oldPhrase &&
        (change.test(before) || event.test(before)) &&
        /^(?:(?:is|was|shall be|hereby|now)\s+)*(?:(?:back\s+)?to|until|sa)$/i.test(between)) ||
        (newPhrase && (event.test(before) || event.test(prefix) || oldPhrase)) ||
        (event.test(before) &&
          /\b(?:will (?:now )?proceed|now (?:held|scheduled)) (?:on|for)\s*$/i.test(prefix)));
    if (disputedOrder) continue;
    const last = pairs.at(-1);
    if (
      previous &&
      last &&
      previous === last.next &&
      previousClose &&
      /^(?:or|and|alternatively|or alternatively|to|through|until|[–—-])$/i.test(between)
    ) {
      warnings.add('A range or alternative date is present. Confirm the exact setting before proceeding.');
      return null;
    }
    if (
      previous &&
      last &&
      previous === last.next &&
      !last.old &&
      previousClose &&
      /^(?:instead of|from|in lieu of)$/i.test(between)
    ) {
      last.old = row;
      continue;
    }
    if (transition) pairs.push({ old: previous, next: row });
    else if (newPhrase && !beforeOld.test(prefix)) pairs.push({ old: null, next: row });
  }
  const keys = unique(pairs.map((x) => (x.old?.date || '') + '/' + x.next.date));
  if (keys.length > 1)
    warnings.add('More than one possible change appears here. Review one direction at a time.');
  return keys.length === 1 ? pairs[0] : null;
}

function affected({
  matter,
  work,
  entries,
  releases,
  links,
  selected,
  oldDate,
  directions,
  passageText,
  source,
  incomplete,
}) {
  const compare = prepareComparison(directions, selected, work, findDates, incomplete);
  const dateSource = directions.find((d) => d.kind === 'date')?.passage || source;
  const hearing = selected
    ? selected.kind === 'hearing'
    : /\b(?:hearing|trial|pagdinig|conference|mediation|arraignment)\b/i.test(dateSource);
  const impacts = [];
  const dependencies = new Set(
    links.filter((x) => x.workId === selected?.id && selected && x.id).map((x) => x.type + '/' + x.id),
  );
  function inspect(type, row, label, fields, directReason, fallback = '') {
    if (!row?.id) return;
    const linked = dependencies.has(type + '/' + row.id);
    let reason = directReason || (linked ? 'Linked to the selected docket item.' : '');
    let excerpt = '',
      connection = 'explicit',
      evidence = dateSource;
    for (const field of fields) {
      const text = asText(field);
      if (oldDate) {
        for (const hit of findDates(text)) {
          if (hit.date !== oldDate || incidentalDate(text, hit, hearing)) continue;
          if (!reason) {
            reason = 'Mentions the earlier date. Check whether it refers to this event.';
            connection = 'uncertain';
          }
          excerpt = span(text, hit.index, hit.end, 220);
          break;
        }
      }
      if (excerpt) break;
    }
    if (!reason) {
      const context = fields.filter(Boolean).join(' ');
      for (const field of fields) {
        const text = asText(field),
          match = compare(text, type, context);
        if (!match) continue;
        excerpt = span(text, match.anchor.index, match.anchor.index + match.anchor[0].length, 220);
        connection = match.uncertain ? 'uncertain' : 'inferred';
        reason = match.reason;
        evidence = match.source;
        // A single work item may depend on consecutive directions. Preserve
        // both verbatim when they fit the same bounded comparison, rather
        // than silently stopping at the first match or duplicating a task.
        for (const d of directions) {
          if (evidence.includes(d.passage) || d.kind === 'date' || !excerpt) continue;
          const other = compare(excerpt, type, context, d);
          if (!other) continue;
          const a = passageText.indexOf(evidence),
            b = passageText.indexOf(other.source);
          if (a < 0 || b < 0) continue;
          const from = Math.min(a, b),
            to = Math.max(a + evidence.length, b + other.source.length);
          const between =
            a < b
              ? passageText.slice(a + evidence.length, b)
              : passageText.slice(b + other.source.length, a);
          if (to - from > 360 || between.trim()) continue;
          evidence = passageText.slice(from, to);
          if (other.uncertain) connection = 'uncertain';
          reason =
            'Several directions may affect this same work. Check each passage and any conditions. ' +
            match.reason;
        }
        break;
      }
    }
    if (!reason) return;
    excerpt ||= span(asText(fallback || fields.find(Boolean)), 0, 0, 220);
    impacts.push({ type, id: row.id, label, excerpt, reason, connection, source: evidence });
  }
  if (selected)
    inspect(
      'date',
      selected,
      selected.label || 'Docket date',
      [selected.source, selected.label],
      'This is the docket item under review.',
      selected.due,
    );
  if (matter) inspect('brief', matter, 'Matter brief', [matter.summary]);
  for (const row of entries) {
    if (row.kind === 'draft' || row.kind === 'note')
      inspect(row.kind, row, row.title || (row.kind === 'draft' ? 'Working draft' : 'Internal note'), [
        row.body,
        row.title,
      ]);
  }
  for (const row of work) {
    if (row.id === selected?.id || ['done', 'closed', 'cancelled', 'canceled'].includes(row.state))
      continue;
    const type = row.kind === 'task' ? 'task' : 'date';
    // Sharing a calendar day alone does not establish a dependency.
    inspect(type, row, row.label || 'Docket item', [row.label, row.source]);
  }
  for (const row of releases) {
    if (row.revoked_at || row.revoked === true) continue;
    inspect(
      'release',
      row,
      row.title || 'Client release',
      [row.body, row.title],
      selected && row.work_id === selected.id ? 'An active release is tied to this docket item.' : '',
      row.date || row.body,
    );
  }
  return impacts;
}

export function analyzeOrder({
  text,
  detail = {},
  selectedWorkId,
  oldDate,
  newDate,
  releases = [],
  links = [],
  incomplete = false,
  extractionIncomplete = false,
} = {}) {
  text = asText(text);
  const warnings = new Set();
  const cases = list(detail?.cases);
  const matter = cases.length === 1 && cases[0].id ? cases[0] : null;
  if (!matter) warnings.add('Open a single verified matter to check affected work.');
  const scoped = (rows) =>
    list(rows).filter(
      (row) =>
        matter &&
        (!row.case_id || row.case_id === matter.id) &&
        (!matter.scope || !row.scope || row.scope === matter.scope) &&
        (!matter.owner_id || !row.owner_id || row.owner_id === matter.owner_id),
    );
  const work = scoped(detail?.work),
    entries = scoped(detail?.entries);
  const missing =
    incomplete ||
    !Array.isArray(detail?.work) ||
    !Array.isArray(detail?.entries) ||
    detail?.work_count > work.length ||
    detail?.entry_count > entries.length ||
    detail?.incomplete ||
    detail?.truncated;
  if (missing)
    warnings.add(
      'Some matter records are missing. Refresh the complete file before relying on this review.',
    );
  if (!text.trim()) warnings.add('No text to inspect. Read the original before recording a change.');
  const quality = screenSource(text, extractionIncomplete, warnings);
  const blocked = quality.incomplete || quality.instruction;
  if (
    /\b(?:within|from (?:receipt|service)|upon (?:receipt|service)|days? (?:after|from)|calendar days?|working days?)\b/i.test(
      text,
    )
  ) {
    warnings.add('Verify service or receipt and any applicable period. No deadline was calculated.');
  }
  // Never turn one surviving date into the replacement when its companion
  // date was invalid or ambiguous. Keep the warning and inspect possible work.
  const dateWarnings = new Set();
  const dates = [...findDates(text, dateWarnings)],
    candidates = unique(dates.map((x) => x.date));
  for (const issue of dateWarnings) warnings.add(issue);
  const dependentDate = dates.length > 0 && change.test(text) && conditional.test(text);
  if (dependentDate)
    warnings.add(
      'The setting may depend on a condition. Check the trigger before selecting a replacement date.',
    );
  const pair =
    blocked || dependentDate || dateWarnings.size || pendingRuling.test(text)
      ? null
      : detectReset(text, dates, warnings);
  const eligible = work.filter(
    (x) =>
      ['hearing', 'deadline', 'appointment'].includes(x.kind) &&
      ['confirmed', 'proposed'].includes(x.state) &&
      validISO(x.due),
  );
  let selected = selectedWorkId ? eligible.find((x) => x.id === selectedWorkId) : null;
  if (selectedWorkId && !selected)
    warnings.add('The selected date is unavailable or no longer active. Refresh the docket.');
  const old = selected?.due || validISO(oldDate) || pair?.old?.date || null;
  if (
    (oldDate && (!validISO(oldDate) || validISO(oldDate) !== old)) ||
    (pair?.old && old !== pair.old.date)
  )
    warnings.add('The earlier date differs from the selected record. Verify the matter and docket item.');
  // Omitted means "suggest a setting". An explicit blank is the lawyer's
  // choice to review the brief without attaching a docket item or its links.
  if (old && selectedWorkId === undefined && !missing && !blocked) {
    const matches = eligible.filter((x) => x.due === old);
    // Coinciding dates alone cannot turn an appointment or filing deadline
    // into a hearing. This check is intentionally limited to explicit labels.
    const kind =
      /\b(?:hearing|pagdinig)\b/i.test(text) && !/\b(?:deadline|appointment)\b/i.test(text)
        ? 'hearing'
        : /\bdeadline\b/i.test(text) && !/\b(?:hearing|appointment|pagdinig)\b/i.test(text)
          ? 'deadline'
          : null;
    if (matches.length === 1 && kind && matches[0].kind !== kind)
      warnings.add(
        'The date matches a different kind of docket item. Check the event before selecting it.',
      );
    else if (matches.length === 1) selected = matches[0];
    else
      warnings.add(
        matches.length
          ? 'Several docket items share the earlier date. Select the correct item.'
          : 'The earlier date does not match an active docket item. Verify the file.',
      );
  }

  if (selected && pair?.old && old === pair.old.date && selected.state === 'proposed')
    warnings.add('The earlier setting was still proposed. Confirm both settings from their sources.');
  const proposedDate = newDate ? validISO(newDate) : pair?.next?.date || null;
  if (proposedDate && proposedDate === old)
    warnings.add('The proposed date is the same as the earlier date.');
  else if (proposedDate && newDate && pair && pair.next.date !== proposedDate)
    warnings.add(
      'The manually entered date differs from the apparent direction. Check the exact passage and record the reason for the correction.',
    );
  else if (proposedDate && newDate && !candidates.includes(proposedDate))
    warnings.add(
      'The replacement date was entered manually and was not found in this text. Verify the correction.',
    );
  const focus =
    pair?.next ||
    dates.find((x) => x.date === proposedDate) ||
    dates.find((x) => x.date === old) ||
    dates[0];
  let passage = '';
  if (focus) {
    const priorDate = pair?.next === focus ? pair.old : null;
    const first = priorDate ? Math.min(priorDate.index, focus.index) : focus.index;
    const last = priorDate ? Math.max(priorDate.end, focus.end) : focus.end;
    const left = text.slice(Math.max(0, first - 220), first);
    const prior = [...left.matchAll(sentence)].at(-1);
    const start = first - left.length + (prior ? prior.index + prior[0].length : 0);
    const right = text.slice(last, last + 220);
    const boundary = right.search(sentence);
    passage = span(text, start, last, 700);
    const exact = text.slice(start, last + (boundary < 0 ? right.length : boundary + 1)).trim();
    if (exact && exact.length <= 700) passage = exact;
  } else passage = span(text, 0, 0, 700);
  const dateQuote =
    pair &&
    passage.length <= 360 &&
    passage.includes(text.slice(pair.next.index, pair.next.end)) &&
    (!pair.old || passage.includes(text.slice(pair.old.index, pair.old.end)))
      ? {
          prior: pair.old ? text.slice(pair.old.index, pair.old.end) : null,
          proposed: text.slice(pair.next.index, pair.next.end),
          passage,
        }
      : null;
  if (pair && !dateQuote)
    warnings.add('Select a shorter complete passage around the date change for comparison.');
  const directions = quality.instruction
    ? []
    : directionsFor(text, dateQuote, warnings, quality.incomplete);
  if (!pair && directions.length) passage = directions[0].passage;
  const dateReview = Boolean(
    selectedWorkId || newDate || old || pair || (!directions.length && event.test(text)),
  );
  if (dateReview && !old) warnings.add('Select the matching docket item to check the earlier date.');
  if (dateReview && !proposedDate)
    warnings.add(
      newDate
        ? 'Enter a valid replacement date.'
        : 'No single replacement date is clear. Only enter a replacement if the original supplies one.',
    );
  if (!directions.length && text.trim() && !blocked && !pair)
    warnings.add(
      'No supported operative direction was identified. Check the original and record any change manually.',
    );
  const source = span(passage, 0, 0, 360);
  const impacts = affected({
    matter,
    work,
    entries,
    releases: scoped(releases),
    links: scoped(links),
    selected,
    oldDate: old,
    directions,
    passageText: text,
    source,
    incomplete: quality.incomplete,
  });
  if (directions.length && !impacts.length)
    warnings.add(
      'No matching work was found in the supplied records. Check unlinked work and the rest of the file.',
    );
  return {
    proposedDate,
    oldDate: old,
    selectedWorkId: selected?.id || null,
    passage,
    warnings: [...warnings],
    impacts,
    candidates,
    directions,
  };
}
