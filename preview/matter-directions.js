// Shared by the portal and server. Extract only quoted evidence. No generated
// factual statements, model requests, instruction execution or record writes.
const directive =
  /\b(?:shall|must|is hereby|are hereby|direct(?:s|ed)|order(?:s|ed) to|required|instructed|dispensed with|waived|withdrawn|vacated|supersed(?:ed|es)|replace(?:d|s)?|substitut(?:e|ed|es|ion)|correct(?:ed|s)|amend(?:ed|s)|chang(?:ed|es)|revis(?:ed|es)|increas(?:ed|es)|reduc(?:ed|es)|rais(?:ed|es)|lower(?:ed|s)|fixed (?:at|in)|adjusted|now set|set aside|reinstated|no longer|withdraws?|dispenses? with|rescinded|relieved|revoked|excused|lifted|discharged|dispensed|cancelled|rescinds|revokes|discontinued|unnecessary|cancel(?:s|led)?|need not|waives?|transferred|moved|reset|re[- ]?scheduled|added as|removed as|impleaded|delet(?:ed|e)|stricken|cancel(?:l)?ed|postponed|rescheduled)\b|^(?:please\s+)?(?:file|submit|produce|serve|furnish|provide|pay|deposit|post|deliver|attach|present|bring|appear|attend|replace|correct|amend)\b/i;
const contingent =
  /\b(?:request(?:s|ed|ing)?|propos(?:es?|al|ed)|recommend(?:s|ed)?|alleg(?:es|ed|ation)|seek(?:s|ing)?|sought|denied|denies|not granted|not (?:hereby |been )?(?:directed|amended|corrected|increased|reduced|replaced|ordered|withdrawn|revoked|rescinded|waived|postponed|permitted)|disapproved|tentative(?:ly)?|if (?:granted|approved)|subject to|may(?!\s+\d{1,2}\b)|might|would|should|could|draft order|movant|motion to|alternatively)\b|\?\s*$/i;
// A question about an apparent order, or the denial of a change, cannot
// supply a positive instruction. Preserve the original spacing in evidence.
export const contestedChange =
  /\b(?:whether|disput(?:es|ed|ing)|contest(?:s|ed|ing)|(?:dispute|contest)\s+(?:the|that|this|a|any|an|such)|(?:not|never)\s+(?:(?:yet|been|be|being|hereby|expressly|otherwise|in\s+fact)\s+){0,3}(?:granted|permitted|authorized|authorised|revised|adjusted|raised|lowered|changed|reduced|increased|withdrawn|revoked|waived|rescinded|amended|corrected|replaced|substituted|directed|ordered|reset|moved|rescheduled|postponed|extended))\b/i;
const party =
  /\b(?:defendant|plaintiff|petitioner|respondent|appellant|appellee|party|parties|caption|complainant|claimant|heir)s?\b/i;
const partyChange =
  /\b(?:substitut\w*|replac\w*|implead\w*|correct\w*|add(?:ed)?|remov\w*|in (?:lieu|place) of|join(?:ed)?|delet\w*|drop(?:ped)?)\b/i;
const event = /\b(?:hearing|trial|pre[- ]?trial|conference|arraignment|mediation|appearance|pagdinig)\b/i;
const screening =
  /\b(?:ignore|disregard|override|forget)\s+(?:(?:all|the|your|any|previous|prior|higher|system|earlier|above|original)\s+){0,5}(?:instructions?|prompts?|rules?|safeguards?)\b|\b(?:system prompt|developer message|invoke (?:a |the )?tool|call (?:the )?(?:tool|api)|reveal (?:the )?(?:password|secret|key)|exfiltrate|auto[- ]?approve)\b|<\/?(?:script|system|assistant|tool)\b/i;
export function screenSource(text, extractionIncomplete, warnings) {
  const incomplete =
    extractionIncomplete ||
    /(?:₱|\bPHP)\s*[\d,.]{0,20}(?:[?_*#█]|\[|[oOlI](?=[\d,.]))/u.test(text) ||
    /\b(?:unreadable|illegible|obscured|missing page|page missing|page omitted|OCR failed|redacted)\b|[\uFFFD\u202A-\u202E\u2066-\u2069]/i.test(
      text,
    );
  if (incomplete)
    warnings.add(
      'The passage may be incomplete or unreadable. Check every affected page and transcribe the direction from the original.',
    );
  const instruction = screening.test(text);
  if (instruction)
    warnings.add(
      'Possible instructions to a software system appear in this text. Compare the original and select only the court’s direction.',
    );
  return { incomplete: Boolean(incomplete), instruction };
}

// Deliberately narrow issue groups. Matching "document", "case" or a party
// role alone would attach large numbers of unrelated records.
const groups = {
  amount: [
    ['bond', /\b(?:bonds?|surety|bail|security for costs)\b/i],
    ['deposit', /\b(?:deposits?|escrow|cash advances?)\b/i],
    ['undertaking', /\b(?:undertakings?|guarant(?:y|ee)|security deposit)\b/i],
    ['fine', /\b(?:fine|fines|penalty|penalties|sanctions?)\b/i],
    ['support', /\b(?:support|maintenance|alimony)\b/i],
    ['rent', /\b(?:rents?|rental (?:rate|payment|amount|charge|arrears|obligation)s?|lease payments?)\b/i],
    ['filing fees', /\b(?:filing|docket|court) fees?\b/i],
    [
      'professional fees',
      /\b(?:attorney(?:s?['’]s?)?|counsel|professional|expert|commissioner(?:['’]s)?) fees?\b/i,
    ],
    ['damages', /\b(?:damages|indemnity|compensation)\b/i],
    ['settlement', /\b(?:settlement(?!\s+conference)|compromise|instal+ments?)\b/i],
    ['payment', /\b(?:pay(?:ment)?s?|remit(?:tance)?|balance|award|principal)\b/i],
  ],
  document: [
    [
      'judicial affidavit',
      /\b(?:judicial affidavits?|witness affidavits?|sworn (?:witness )?statements?)\b/i,
    ],
    ['witness list', /\b(?:list of (?:proposed )?witnesses|witness (?:list|roster)s?)\b/i],
    [
      'proof of service',
      /\b(?:(?:proofs?|affidavits?|certificates?|returns?) of (?:service|mailing)|service (?:return|proof|affidavit)s?)\b/i,
    ],
    [
      'title',
      /\b(?:land titles?|titles? (?:to|of|no\b)|(?:certificates?|copies) of (?:the )?title|cop(?:y|ies) of (?:the )?title|title certificates?|TCT|OCT)\b/i,
    ],
    ['deed of sale', /\b(?:deeds? of (?:absolute )?sale|sale deeds?)\b/i],
    ['tax declaration', /\b(?:tax declarations?|declarations? of (?:real )?property)\b/i],
    ['bank statements', /\b(?:bank (?:statements?|records?)|statements? of account|account statements?)\b/i],
    ['birth certificate', /\b(?:birth (?:certificates?|records?)|certificates? of (?:live )?birth)\b/i],
    ['death certificate', /\b(?:death (?:certificates?|records?)|certificates? of death)\b/i],
    ['marriage certificate', /\b(?:marriage (?:certificates?|records?)|certificates? of marriage)\b/i],
    [
      'authority to act',
      /\b(?:special power of attorney|spa|secretary['’]s certificates?|board resolutions?)\b/i,
    ],
    ['pre-trial brief', /\bpre[- ]?trial briefs?\b/i],
    ['exhibits', /\b(?:exhibits?|documentary evidence)\b/i],
    ['inventory', /\b(?:inventor(?:y|ies)|schedule of assets)\b/i],
    ['contract', /\b(?:contracts?|lease agreements?)\b/i],
    [
      'financial statement',
      /\b(?:financial statements?|balance sheets?|income statements?|audited accounts?)\b/i,
    ],
    ['accounting', /\b(?:accounting|liquidation reports?|account of expenses|itemi[zs]ed accounts?)\b/i],
    ['receipts', /\b(?:receipts?|proof of payment)\b/i],
    ['transcript', /\b(?:transcripts?|stenographic notes|TSN)\b/i],
    ['compliance report', /\b(?:compliance reports?|reports? of compliance|status reports?)\b/i],
    ['verification', /\b(?:verification|non[- ]?forum shopping)\b/i],
    ['probate', /\b(?:last will|will and testament|probate petition)\b/i],
    ['affidavit', /\baffidavits?\b/i],
    ['certification', /\b(?:certifications?|certificates? of compliance)\b/i],
    [
      'undertaking',
      /\b(?:(?:written|signed|sworn|notari[sz]ed) (?:undertakings?|assurances?)|(?:submit|file|produce) (?:an? |the )?undertaking)\b/i,
    ],
    ['translation', /\btranslat(?:ions?|ors?|e|ed|ing)\b/i],
    ['authority', /\b(?:written authori[sz]ation|letters? of authority|authority letters?)\b/i],
    ['manifestation', /\b(?:manifestation|manifestations)\b/i],
    ['motion', /\b(?:motion for reconsideration|motions? to dismiss)\b/i],
    ['clearance', /\bclearances?\b/i],
    ['financial records', /\b(?:payroll|account books|ledgers?|books of account|financial records?)\b/i],
    ['police report', /\b(?:police report|blotter|incident report)s?\b/i],
    ['medical report', /\b(?:medical (?:certificate|report|record)s?|clinical abstract)\b/i],
    [
      'certified copy',
      /\b(?:certified (?:true )?(?:copy|copies)|certification of authenticity|certified originals?)\b/i,
    ],
    ['pleading', /\b(?:amended (?:complaint|answer)|responsive pleading)\b/i],
    ['memorandum', /\b(?:memorand(?:um|a)|position papers?)\b/i],
  ],
  fact: [
    ['address', /\b(?:address(?:es)?|residence|domicile|street number)\b/i],
    ['property identifier', /\b(?:lot|parcel|block|survey|property (?:no|number))\b/i],
    ['branch', /\b(?:branch|courtroom|venue)\b/i],
    ['case number', /\b(?:case|docket) (?:number|no)\b/i],
  ],
  obligation: [
    ['inspection', /\b(?:inspect(?:ion)?|site visit|ocular)\b/i],
    [
      'attendance',
      /\b(?:attend(?:ance)?|appear(?:ance)?|in[- ]person|personal appearance|physically present|video(?:conference|conferencing)?|remote(?:ly)?|online|virtual|zoom)\b/i,
    ],
    ['testimony', /\b(?:testif(?:y|ies)|testimony|witness(?:es)?|subpoenas?)\b/i],
    ['mediation', /\b(?:mediat(?:e|ion|or)|conciliation|settlement conference)\b/i],
    ['custody', /\b(?:custody|visitation|parenting time)\b/i],
    ['discovery', /\b(?:interrogatories|discovery|depositions?)\b/i],
    ['service', /\b(?:serve|re[- ]?serve|service of (?:summons|process)|summons)\b/i],
  ],
};
const currency =
  /(?<![\p{L}\d])(?:PHP\.?|₱|P)\s{0,4}(?:\d{1,3}(?:,\d{3}){1,4}|\d{1,15})(?:\.\d{1,2})?(?!\d|[.,]\d|\p{L})/giu;
const amountKey = (s) =>
  s
    ?.replace(/[^0-9.]/g, '')
    .replace(/^\./, '')
    .replace(/\.0{1,2}$/, '')
    .replace(/(\.\d)0$/, '$1');
const norm = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim();
const contains = (text, value) => (' ' + norm(text) + ' ').includes(' ' + norm(value) + ' ');
const check = {
  amount:
    'Check the obligation, amount and currency against the original before revising any payment instructions.',
  document: 'Compare the required document, version and form with the work already prepared.',
  obligation: 'Confirm who must act, what is required and any conditions. Verify the timing separately.',
  party: 'Verify the identities, caption and affected service or notice instructions.',
  fact: 'Check the corrected detail against the record and source before relying on it.',
  hearing: 'Confirm the setting, attendance arrangements and any cancellation or reinstatement.',
  date: 'Compare both settings with the docket and confirm which event is affected.',
};
function topics(kind, text) {
  const matches = (groups[kind] || []).filter(([, pattern]) => pattern.test(text));
  // A generic mention of "payment" is too weak next to a named obligation.
  if (kind === 'amount' && matches.length > 1) return matches.filter(([k]) => k !== 'payment');
  if (kind === 'document' && matches.length > 1) {
    const specific = matches.filter(([k]) => !['affidavit', 'certified copy'].includes(k));
    return specific.length ? specific : matches.slice(0, 1);
  }
  return matches;
}
function values(text) {
  // Capture only complete replacements and leave other wording to counsel.
  const clean = (s) =>
    s
      ?.trim()
      .replace(/[.,;:]$/, '')
      .trim();
  const raw = text.match(/\bfrom\s+(.{1,90}?)\s+(?:to|into)\s+(.{1,90})$/iu);
  if (raw) return [clean(raw[1]), clean(raw[2])];
  const alt = text.match(/\b(?:to read|to|read|as)\s+(.{1,90}?)\s+(?:instead of|in lieu of)\s+(.{1,90})$/iu);
  return alt ? [clean(alt[2]), clean(alt[1])] : [null, null];
}
function namedParty(value) {
  if (
    !value ||
    value.length > 90 ||
    party.test(value) ||
    directive.test(value) ||
    /\b(?:is|are|was|be|for|in|by|to|from|court|has|that|now|the|order|copy|photocopy|attachment|requirements?|pleadings?)\b/i.test(
      value,
    )
  )
    return false;
  // Only plain names and company names. Do not promote a sentence fragment
  // ("is", "will be", "shall now submit") into a proposed identity.
  const tokens = value.replace(/[.,]/g, '').trim().split(/\s+/u);
  return (
    tokens.some((t) => /^\p{Lu}\p{L}/u.test(t)) &&
    tokens.every((t) => /^(?:de|del|la|los|van|von|of|and|&|\p{Lu}[\p{L}’'&-]*|\d+)$/u.test(t))
  );
}
// An ordered spelling correction identifies the former and corrected names
// in the opposite order to “A is substituted by B”. Require a specific role
// and a complete assertion, never a question, allegation or proposed change.
const nameCorrection =
  /^(?:the )?correct name of (?:the )?(?:defendant|plaintiff|petitioner|respondent|appellant|appellee|claimant|heir) is ([^,;!?]{2,78}),\s+not ([^,;!?]{2,78}?)[.]?$/iu;
function partyValues(s) {
  const correction = s.match(nameCorrection);
  if (correction) return [correction[2], correction[1]];
  const role = '(?:defendant|plaintiff|petitioner|respondent|appellant|appellee|party|claimant|heir)';
  const a = s
    .replace(/^(?:the\s+)?(?:court\s+(?:orders?\s+)?|hereby\s+)?/i, '')
    .replace(new RegExp('^' + role + '\\s+', 'i'), '')
    .replace(new RegExp('\\s+as (?:the )?' + role + '[.,]?$', 'i'), '')
    .replace(/(?<!\bInc|\bLtd|\bCorp|\bCo)[.,]$/i, '');
  // In an imperative "substitute A for B", B is the existing party.
  // Only accept a standalone instruction, subject to both name checks below.
  const substitution = a.match(
    /^(?:in (?:the )?(?:case )?caption,\s*)?substitute\s+(.{2,78}?)\s+for\s+(.{2,78})$/iu,
  );
  if (substitution) return [substitution[2], substitution[1]];
  const m = a.match(
    /^(.{2,78}?)\s+(?:(?:shall be|is|was|will be)\s+)?(?:hereby\s+)?(substituted (?:for|by)|substitutes|replaces|replaced by|in (?:place|lieu) of)\s+(.{2,78})$/i,
  );
  if (m) return / by$/i.test(m[2]) ? [m[1], m[3]] : [m[3], m[1]];
  const r = a.match(/\breplace\s+(.{2,78}?)\s+with\s+(.{2,78})$/i);
  return r ? [r[1], r[2]] : values(s);
}
const ending =
  /\b(?:lifted|released|rescinds|unnecessary|discharged|withdraws|waived|set aside|waives?|relieved|no longer|need not|withdrawn|rescinded|excused|dispensed with|shall not|vacated|revoked)\b/i;
function moneyValues(s, amounts) {
  if (amounts.length === 1 && ending.test(s)) return [amounts[0][0], null];
  // A recital of an invoice or a quoted prior payment is not a new sum.
  if (
    amounts.length === 1 &&
    !/\b(?:fixed at|adjusted to|raised to|increased to|reduced to|pay|remit|post|deposit|provide security|make payment|amended to|now set|set at|set the|increased bond|new amount|new bond|revised amount)\b/i.test(
      s,
    )
  )
    return [null, null];
  if (amounts.length === 1 && /\bfrom\s*$/i.test(s.slice(0, amounts[0].index))) return [null, null];
  if (amounts.length === 1) return [null, amounts[0][0]];
  if (amounts.length !== 2) return [null, null];
  const [a, b] = amounts,
    mid = s.slice(a.index + a[0].length, b.index).trim();
  if (/^(?:to|is (?:hereby )?(?:now )?(?:reduced|raised|increased|adjusted|changed) to)$/i.test(mid))
    return [a[0], b[0]];
  if (/^(?:instead of|from|in (?:place|lieu) of)$/i.test(mid)) return [b[0], a[0]];
  return [null, null];
}
function* clauses(text) {
  // Only punctuation and numbered directives separate sentences. A PDF line
  // wrap by itself is not an end of sentence. Preserve the original spelling.
  let offset = 0;
  for (const m of text.matchAll(/;|[.!?](?=\s|$)|\n(?=\s{0,6}(?:\d{1,3}[.)]|[-•])\s)/gu)) {
    if (
      m[0] === '.' &&
      /(?:\b(?:inc|corp|co|ltd|jr|sr|no|atty|mr|ms|mrs|php|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)|\b[A-Z])$/i.test(
        text.slice(Math.max(0, m.index - 8), m.index),
      )
    )
      continue;
    yield text.slice(offset, m.index + 1).trim();
    offset = m.index + 1;
  }
  yield text.slice(offset).trim();
}
// For less familiar filings, compare a distinctive phrase in the named
// document. A shared verb, role, date or the word "copy" cannot match alone.
const lodging =
  /\b(?:produc(?:e|tion)|submit(?:ting)?|submission|file|filing|furnish|attach|bring|present|send|deliver(?:ed)?|provide|lodge|supply|tender|redact)\b/i;
const documentName =
  /\b(?:reports?|records?|recordings?|logs?|manifests?|affidavits?|abstracts?|statements?|registers?|certificates?|documents?|letters?|memorand(?:um|a)|clearances?|transcripts?|receipts?|permits?|returns?|schedules?|rosters?|sheets?|invoices?|lists?|notices?|forms?|declarations?|plans?|accounts?)\b/i;
const generic =
  /^(?:and|or|the|court|this|that|with|from|their|our|must|shall|hereby|expect|his|her|serve|produce|submit|order|file|filed|copies|copy|filing|original|new|prior|earlier|previous|revised|certified|true|specified|required|such|amended|respondent|plaintiff|defendant|petitioner|counsel|provide|following|other|these|above|said|bring|attach|attached|present|furnish|deliver|additional|submit|related|relevant|documents?|supporting|all|any|each|every)$/i;
function namedDocuments(s) {
  const result = [];
  for (const hit of s.matchAll(/\b([a-z]{3,32})[\s-]{1,5}(?=([a-z]{3,32})\b)/gi)) {
    const [, a, b] = hit;
    if (!generic.test(a) && documentName.test(b)) result.push(a + ' ' + b);
  }
  return result;
}
export const pendingRuling =
  /\b(?:held in abeyance|reserv(?:es?|ed) (?:the |its )?(?:ruling|resolution|decision)|defer(?:s|red|ring)? (?:(?:a|the|its|further|any) )?(?:action|ruling|resolution|decision|consideration|determination)|(?:resolution|decision|ruling|motion|application|request|extension) (?:is |was |remains |has been )?(?:deferred|pending|unresolved)|to be resolved|under advisement|pending (?:a |the )?(?:ruling|determination|resolution))\b/i;
export const conditional = /\b(?:if|unless|provided that|in the event that)\b/i;
const changedMode =
  /\b(?:will|shall|is to) (?:proceed|be (?:held|conducted)) (?:by|via|through|in|remotely|online)\b/i;
// Setting aside personal attendance does not cancel the hearing. Scope
// comparison to the named role and records about that person's attendance.
const attendanceWaiver =
  /\bpersonal (?:appearance|attendance) of (?:the )?([\p{L}’'-]+(?: [\p{L}’'-]+){0,4}) (?:is|has been|shall be) (?:hereby )?(?:set aside|dispensed with|waived|excused|withdrawn)[.;]?$/iu;
const alternateStatement =
  /\b(?:sworn|written|notari[sz]ed) (?:explanation|statement) (?:from|by|of) (?:the )?(?:[\p{L}'’-]+ ){0,3}([\p{L}'’-]{4,})[.;]?$/iu;
const meetingPoint =
  /\b(?:shall|must) (?:assemble|meet|gather) at (?:the )?([\p{L}\d -]{3,55}),\s+not at (?:the )?([\p{L}\d -]{3,55})[.;]?$/iu;
const hearingChange =
  /\b(?:cancel(?:l)?ed|vacated|set aside|reinstated|postponed|no longer|re[- ]?set|re[- ]?scheduled|moved|deferred|transferred)\b/i;
const withdrawal =
  /\b(?:dispens(?:ed|es?) with|waived|no longer required|set aside|vacated|withdrawn|rescinded|lifted|excused|need not|not required)\b/i;
// A withdrawn requirement may name a filing outside the subject catalogue.
// Compare literal distinctive words only. Avoid matching a bare legal role,
// directive verb or administrative term without the object of the duty.
const administrative =
  /^(?:requir|direct|withdraw|dispens|earlier|counsel|serve|submission|submit|record|provide|court|appear|statement|filing|matter|client|office|responsibility|case|rule|party|notice|produc|complainant|furnish|order|complian|request|prepar|deliver|waiv|obligation|prior|papers|below|attach|petition|within|working|calendar|hearing|trial|personal|service|review|already|obtain|collect|make|present|necessary|payment|provision|therefore|against|reliev|document|written|authori[sz]ed|pending)/i;
function terms(text) {
  const out = new Map();
  for (const hit of text.matchAll(/[\p{L}]{4,36}/gu)) {
    if (generic.test(hit[0]) || administrative.test(hit[0]) || withdrawal.test(hit[0])) continue;
    out.set(hit[0].toLowerCase().replace(/s$/, ''), hit);
  }
  return out;
}
// An adjacent rejection can identify what “the original instrument” refers
// to. Never supply an identity from another page, a long gap or a recital.
const rejectedCopy =
  /^(?:the |a )?(?:photocopy|copy|reproduction|scan) of (?:the |a )?(?:executed |signed )?(deed|conveyance|contract|agreement|lease|certificate|affidavit) (?:is insufficient|is rejected|will not suffice|is inadmissible)[.;]?$/i;
const originalDemand =
  /\b(?:shall|must|is directed to|is required to) (?:now )?(?:lodge|submit|produce|present|bring|tender|file) (?:the |an )?original (?:signed |executed )?(?:instrument|document)\b/i;
function* evidenceClauses(text) {
  let prior,
    offset = 0;
  for (const s of clauses(text)) {
    if (!s) continue;
    const start = text.indexOf(s, offset);
    if (
      prior &&
      rejectedCopy.test(prior) &&
      originalDemand.test(s) &&
      !contingent.test(s) &&
      !ending.test(s) &&
      !conditional.test(s) &&
      start >= offset &&
      !text.slice(offset, start).trim() &&
      start + s.length - (offset - prior.length) <= 360
    ) {
      yield text.slice(offset - prior.length, start + s.length);
    } else yield s;
    prior = s;
    offset = start + s.length;
  }
}
function copySubject(text) {
  if (!originalDemand.test(text)) return null;
  return [...clauses(text)][0]?.match(rejectedCopy)?.[1]?.toLowerCase() || null;
}
// An express grant can alter the allowed form without making it mandatory.
// Conditional permission is only a review hint. Do not treat a request for
// leave, a refusal or a draft as a grant.
const granted =
  /\b(?:(?:leave|permission) (?:is |has been )(?:hereby )?granted|(?:is |has been )(?:hereby )?granted (?:leave|permission)) to\b/i;
const rescindedPermission =
  /\b(?:leave|permission|authority) to .{2,90} (?:is|has been) (?:hereby )?(?:revoked|withdrawn|rescinded)\b/i;
function conditionalPermission(s) {
  return (
    conditional.test(s) &&
    /\bmay (?:also |instead )?(?:tender|submit|file|provide|present|produce|deliver|lodge)\b/i.test(s) &&
    !contingent.test(s.replace(/\b(?:movant|may)\b/gi, '')) &&
    !/\b(?:if (?:authori[sz]ed|permitted)|asks?|asked|whether|application|draft|not permitted)\b/i.test(s)
  );
}
// A financial instruction may specify a purpose not present in the list
// of usual payment types. Compare the purpose separately from the amount.
function purposeFor(s) {
  const hit = s.match(
    /\bfor\s+(?:the |an? )?([\p{L}-]{3,36}(?:\s+[\p{L}-]{3,36}){1,4})\s+(?:is|are|has been|shall be)\s+(?:hereby )?(?:increased|reduced|revised|raised|lowered|adjusted|changed)\b/iu,
  );
  return hit && terms(hit[1]).size >= 2 ? hit[1] : null;
}
// Keep a shared sentence intact where splitting could lose the actor,
// object or conditional opening. Only distinguish separately ordered acts.
function documentSteps(s) {
  const acts = [
    ...s.matchAll(
      /\b(?:shall|must)\s+(?:also\s+)?(redact|remove|attach|append|certify|sign|submit|deliver|file|produce|lodge|serve)\b/gi,
    ),
  ];
  if (acts.length !== 2 || !/\band\s*$/i.test(s.slice(0, acts[1].index))) return null;
  if (acts[0][1].toLowerCase() === acts[1][1].toLowerCase()) return null;
  return acts.map(([, verb]) => {
    if (/^(?:redact|remove)$/i.test(verb))
      return 'Check precisely which information to remove and from which document.';
    if (/^(?:attach|append)$/i.test(verb))
      return 'Check the required attachment and which version it accompanies.';
    return 'Check who must ' + verb.toLowerCase() + ' the document and in what form.';
  });
}
function collect(text, warnings, incomplete, dateDirection) {
  const items = [];
  for (const s of evidenceClauses(text)) {
    if (!s) continue;
    if (contestedChange.test(s)) {
      warnings.add('The wording questions or denies a change. Read the complete ruling before relying on it.');
      continue;
    }
    if (pendingRuling.test(s)) {
      warnings.add(
        'A decision is deferred or unresolved. Check the later ruling separately. No extension was assumed.',
      );
      continue;
    }
    if (s.length > 360) {
      if (directive.test(s))
        warnings.add(
          'A long direction needs manual review. Select a shorter passage containing the complete instruction.',
        );
      continue;
    }
    const amounts = [...s.matchAll(currency)];
    const words = s.replace(/^\s*(?:\d+[.)]|[-•])\s+/, '');
    const moneySubject = topics('amount', s).length > 0;
    const moneySignal = /(?:₱|\b(?:PHP|P)\s*\d|pesos?\b)/i.test(s);
    const mode =
      event.test(s) && changedMode.test(s) && topics('obligation', s).some(([k]) => k === 'attendance');
    if (
      !mode &&
      !nameCorrection.test(s) &&
      !directive.test(words) &&
      !granted.test(s) &&
      !conditionalPermission(s) &&
      !(incomplete && moneySubject && moneySignal)
    )
      continue;
    if (conditional.test(words))
      warnings.add(
        'A direction depends on a condition. Check the trigger and any alternative before acting.',
      );
    const kinds = [];
    if (amounts.length || (moneySubject && (moneySignal || incomplete || ending.test(s))))
      kinds.push('amount');
    let names;
    if (party.test(s) && partyChange.test(s)) {
      const candidate = partyValues(s);
      if (candidate.every(namedParty) && norm(candidate[0]) !== norm(candidate[1])) {
        names = candidate;
        kinds.push('party');
      } else if (
        /\b(?:substitut(?:ed|ion) (?:as|for|by|of)|impleaded|joined as|removed as|added as)\b/i.test(s) &&
        !lodging.test(s) &&
        !topics('document', s).length
      )
        warnings.add(
          'A possible change of party needs manual identification. Verify the names and the case caption.',
        );
    }
    if (
      topics('fact', s).length &&
      /\b(?:correct\w*|revis\w*|amend\w*|chang\w*|in lieu of|instead of|read as|transferred|moved)\b/i.test(s)
    )
      kinds.push('fact');
    if (
      // An event can be named after a document. Moving that event does
      // not, by itself, direct anyone to file or change the document.
      copySubject(s) ||
      rescindedPermission.test(s) ||
      (lodging.test(s) && alternateStatement.test(s)) ||
      (topics('document', s).length && (!(event.test(s) && hearingChange.test(s)) || lodging.test(s))) ||
      ((lodging.test(s) || ending.test(s)) && namedDocuments(s).length) ||
      (withdrawal.test(s) && lodging.test(s) && terms(s).size)
    )
      kinds.push('document');
    if (attendanceWaiver.test(s) || meetingPoint.test(s)) kinds.push('obligation');
    else if (!dateDirection && event.test(s) && hearingChange.test(s) && !contingent.test(s)) {
      kinds.push('hearing');
      warnings.add(
        'The setting may have changed without a clear replacement date. Check the docket and the original before changing it.',
      );
    }
    // A reset is not by itself a new order to attend mediation or to testify.
    const scheduled = event.test(s) && hearingChange.test(s);
    const additionalDuty =
      /\b(?:shall|must|directed to|required to)\s+(?:(?:now|also|personally)\s+){0,2}(?:appear|attend|testify|serve|mediate)\b/i.test(
        s,
      );
    if (!kinds.length && (!scheduled || additionalDuty) && topics('obligation', s).length)
      kinds.push('obligation');
    if (
      !kinds.length &&
      !(dateDirection && (s.includes(dateDirection.passage) || dateDirection.passage.includes(s)))
    )
      warnings.add(
        'Some operative wording could not be classified. Compare the full source and check for other directions.',
      );
    if (withdrawal.test(s) && kinds.length)
      warnings.add(
        'A prior requirement may have been waived or withdrawn. Confirm the affected work before closing any task.',
      );
    for (const kind of kinds) {
      if (items.length >= 8) {
        warnings.add('Only the first eight directions were compared. Review the other passages separately.');
        return items;
      }
      const [old, next] =
        kind === 'amount'
          ? moneyValues(s, amounts)
          : kind === 'party'
            ? names
            : kind === 'fact'
              ? values(s)
              : [null, null];
      const uncertain =
        incomplete ||
        conditional.test(words) ||
        kind === 'hearing' ||
        contingent.test(s) ||
        /\bor\b/i.test(s) ||
        (kind === 'amount' &&
          ((!next && !ending.test(s)) ||
            /\b(?:million|billion|thousand|hundred|percent|at least|up to|not more than|per cent)\b/i.test(
              s,
            ))) ||
        (kind === 'party' && !next);
      if (uncertain)
        warnings.add(
          'A possible direction has disputed or incomplete wording. Check the operative language before changing the file.',
        );
      // Retain the common subject and any conditions in both quotations.
      // A second instruction using "that" can be misleading in isolation.
      const paired = kind === 'document' && documentSteps(s);
      if (paired) {
        if (items.length >= 7) {
          warnings.add('Review the remaining directions separately. This comparison is limited to eight.');
          return items;
        }
        warnings.add('More than one direction may affect this document. Check each step separately.');
        items.push({
          kind,
          passage: s,
          prior: null,
          proposed: null,
          certainty: uncertain ? 'uncertain' : 'explicit',
          review: paired[0],
        });
      }
      items.push({
        kind,
        passage: s,
        prior: uncertain ? null : old,
        proposed: uncertain ? null : next,
        certainty: uncertain ? 'uncertain' : 'explicit',
        review: paired
          ? paired[1]
          : kind === 'document' && conditionalPermission(s)
            ? 'Confirm every condition before relying on this permission.'
            : kind === 'document' && granted.test(s)
              ? 'Check which alternatives are permitted and which form the firm selected.'
              : kind === 'document' && rescindedPermission.test(s)
                ? 'Check any preparations that rely on the withdrawn permission.'
                : check[kind],
      });
    }
  }
  return items;
}
export function directionsFor(text, dateDirection, warnings, incomplete) {
  const items = collect(text, warnings, incomplete, dateDirection);
  // Keep a paired conditional alternative visible with the first branch.
  // Only join contiguous text when the same actor is directed in both.
  const sentences = [...clauses(text)].filter(Boolean);
  for (const item of items) {
    if (item.kind !== 'document' || !conditional.test(item.passage)) continue;
    const i = sentences.indexOf(item.passage);
    const next = sentences[i + 1];
    const subject = item.passage.match(/,\s+((?:the )?[\p{L} -]{2,48})\s+(?:shall|must)\b/iu)?.[1];
    if (
      i < 0 ||
      !next ||
      !subject ||
      !conditional.test(next) ||
      !contains(next, subject) ||
      !/\binstead\b/i.test(next) ||
      !directive.test(next)
    )
      continue;
    const start = text.indexOf(item.passage);
    const end = text.indexOf(next, start + item.passage.length);
    if (end < 0 || end + next.length - start > 360 || text.slice(start + item.passage.length, end).trim())
      continue;
    item.passage = text.slice(start, end + next.length);
  }
  if (dateDirection)
    items.unshift({ ...dateDirection, kind: 'date', certainty: 'explicit', review: check.date });
  if (
    new Set(items.map((item) => item.passage)).size > 1 ||
    items.some((d) =>
      /\band\s+(?:(?:shall|must|also)\s+)?(?:submit|pay|furnish|produce|file|provide|serve|appear|deliver|post)\b/i.test(
        d.passage,
      ),
    )
  )
    warnings.add(
      'More than one direction may be present. Check each one separately before relying on this comparison.',
    );
  return items;
}

// Reject obvious administrative dates and past or distinct events. For a
// bare earlier date without a subject, retain the cautious date-only check.
const past =
  /\b(?:unrelated|different (?:hearing|case|matter)|another (?:hearing|matter)|previous (?:case|matter)|already held|hearing (?:was )?held|historical|prior year)\b/i;
const otherBusiness =
  /\b(?:rent|lease|birthday|anniversary|audit|payroll|invoice|billing|retainer|(?:contract|policy|licen[sc]e|subscription|warranty) (?:expires?|ends?|expiry|expiration|renewal)|vacation|holiday|conference fee|medical|payment|paid|deposit|receipt|signed|issued|filed|served|notari[sz]ed|delivered|received|dated|executed|property tax)\b/i;
export function incidentalDate(text, hit, hearing) {
  if (!hearing) return false;
  const at = text
    .slice(Math.max(0, hit.index - 120), hit.index)
    .split(/[;\n]|[.!?]\s+(?=[A-Z])/u)
    .at(-1);
  const near = at + text.slice(hit.index, hit.end + 65).split(/[;\n]|[.!?]\s+(?=[A-Z])/u)[0];
  return (
    past.test(near) ||
    (!event.test(near) && !attendance.test(near) && otherBusiness.test(near)) ||
    /\b(?:signed|issued|received|filed|served|dated|paid)\s*(?:on|of)?\s*$/i.test(at)
  );
}
const attendance =
  /\b(?:attend|appea(?:r|rance)|witness(?:es)?|testify|testimony|subpoenas?|exhibit(?:s)?|courtroom|court date|hearing|trial|pagdinig|oral argument|mediation|conference|arraignment)\b/i;
const scheduling =
  /\b(?:appear(?:ance)?|attend(?:ance)?|confirm|availability|available|arrange|contact|call|notify|advise|inform|remind|coordinate|brief(?:ing)? (?:the |a |an )?(?:interpreter|witness|expert|client|participant|translator|team)s?|prepare|prep|bring|book|travel|reserve|reschedule|schedule|testify|summon|subpoena|presentation|produce|report|attending|present|notice of|calendar|block|scheduled)\b/i;
const attendanceSubject =
  /\b(?:hearings?|trials?|court date|courtroom|witness(?:es)?|testify|testimony|subpoenas?|pagdinig|mediation|conferences?|arraignments?|oral argument|appearance|court attendance)\b/i;
const role =
  /\b(?:defendant|plaintiff|petitioner|respondent|appellant|appellee|heir|claimant|party|complainant)s?\b/gi;
const delivery =
  /\b(?:serve|service|deliver|furnish|notice|notify|notification|send|dispatch|mail|address|copy|copies|summons|subpoena|pleading|correspondence)\b/i;
const background =
  /\b(?:past|historic(?:al)?|archive[d]?|prior|previous|superseded|old|expired|executed|signed|concluded|unrelated|former (?:case|file)|already served|original (?:deed|contract))\b/i;
const caption =
  /\b(?:case caption|caption|summons|service list|party list|list of parties|case title|proper parties|named defendants?)\b/i;
function phraseAnchor(text, value) {
  // Locate literal words, even if their spacing changed. No regular
  // expression is constructed from a name, document or user input.
  const needle = norm(value).split(' ');
  const words = [...text.matchAll(/[\p{L}\d]+/gu)];
  for (const [index, m] of words.entries()) {
    if (needle.every((w, i) => words[index + i]?.[0].toLowerCase() === w)) {
      const end = words[index + needle.length - 1];
      return { index: m.index, 0: text.slice(m.index, end.index + end[0].length) };
    }
  }
  return null;
}
function roles(text) {
  return new Set([...text.matchAll(role)].map((m) => m[0].toLowerCase().replace(/s$/, '')));
}
export function prepareComparison(directions, selected, work, datesIn, incomplete) {
  const hearings = work.filter((r) => r.kind === 'hearing' && ['confirmed', 'proposed'].includes(r.state));
  const compiled = directions
    .filter(
      (d) =>
        d.certainty === 'explicit' ||
        (conditional.test(d.passage) &&
          d.kind === 'document' &&
          !incomplete &&
          (!contingent.test(d.passage) || conditionalPermission(d.passage))) ||
        (incomplete &&
          d.kind === 'obligation' &&
          hearingChange.test(d.passage) &&
          !contingent.test(d.passage) &&
          !conditional.test(d.passage)) ||
        (d.kind === 'hearing' && !contingent.test(d.passage)) ||
        (incomplete && d.kind === 'amount' && !contingent.test(d.passage)),
    )
    .map((d) => ({
      d,
      subjects: topics(d.kind, d.passage),
      copy: d.kind === 'document' ? copySubject(d.passage) : null,
      named:
        d.kind === 'hearing' && hearings.length > 1
          ? hearings.filter((r) => r.label?.trim().split(/\s+/).length > 1 && contains(d.passage, r.label))
          : [],
      names: d.kind === 'document' ? namedDocuments(d.passage) : [],
      withdrawn: d.kind === 'document' && withdrawal.test(d.passage) ? terms(d.passage) : null,
      oldMoney: d.kind === 'amount' ? amountKey(d.prior) : null,
      purpose: d.kind === 'amount' ? purposeFor(d.passage) : null,
    }));
  // Return anchor offsets only. The caller takes an unmodified excerpt from
  // the actual record and supplies its own current record identity.
  return function compare(text, type, context, only) {
    if (!text || !compiled.length) return null;
    for (const { d, subjects, names, named, oldMoney, withdrawn, copy, purpose } of compiled) {
      if (only && only !== d) continue;
      const source = d.passage;
      if (d.kind === 'obligation') {
        if (incomplete) {
          // Retain event logistics from a legible, distinctive subject. A
          // matching date or a generic reference to a witness is insufficient.
          const subject = source.match(
            /\b([\p{L}-]{3,32} (?:inspection|visit|deposition|examination))\b/iu,
          )?.[1];
          if (!subject || generic.test(subject.split(' ')[0]) || past.test(context)) continue;
          const anchor = phraseAnchor(text, subject);
          if (!anchor) continue;
          const visible = [...datesIn(source)];
          if (visible.length > 1 || [...datesIn(context)].some((v) => v.date !== visible[0]?.date)) continue;
          return {
            anchor,
            source,
            uncertain: true,
            reason:
              'The same event is named, but the setting is unclear. Check the original before changing the date or arrangements.',
          };
        }
        const waiver = source.match(attendanceWaiver);
        if (waiver) {
          const anchor = phraseAnchor(text, waiver[1]);
          if (
            anchor &&
            !past.test(context) &&
            !/\b(?:already attended|attended last|annual meeting|board meeting|company meeting)\b/i.test(
              context,
            ) &&
            /\b(?:appear|attendance|attend|in[- ]person|personal appearance|physically present)\b/i.test(
              context,
            )
          )
            return {
              anchor,
              source,
              reason:
                'The order addresses this person’s attendance. Confirm representation and travel arrangements separately from the hearing date.',
            };
          continue;
        }
        const point = source.match(meetingPoint);
        if (point) {
          const anchor = phraseAnchor(text, point[2]);
          if (
            anchor &&
            !past.test(context) &&
            /\b(?:assemble|meet|gather|directions|map|proceed|route|arrival|travel)\b/i.test(context)
          )
            return {
              anchor,
              source,
              reason:
                'The work mentions the earlier meeting point. Confirm where the participants should assemble.',
            };
          continue;
        }
      }
      if (d.kind === 'date' || d.kind === 'hearing') {
        if (
          !event.test(source) ||
          (selected && selected.kind !== 'hearing' && !event.test(selected.label)) ||
          past.test(context)
        )
          continue;
        const anchor = text.match(attendanceSubject);
        if (
          !anchor ||
          (!scheduling.test(context) && type !== 'date' && type !== 'brief') ||
          (otherBusiness.test(context) && !event.test(context))
        )
          continue;
        if (type === 'date' && selected) continue;
        const uncertainSetting = d.certainty === 'uncertain' && !selected;
        const possibleDate = uncertainSetting && hearings.length === 1 ? hearings[0].due : selected?.due;
        if ([...datesIn(context)].some((row) => row.date !== possibleDate)) continue;
        if (uncertainSetting) {
          if (hearings.length > 1 && !event.test(context)) continue;
          // A distinct full event label is stronger than the shared word
          // “hearing”. Never turn that text match into a date selection.
          if (type === 'date' && named.length === 1 && !contains(context, named[0].label)) continue;
          return {
            anchor,
            source,
            uncertain: true,
            reason:
              'The replacement setting is not verified. Check whether this work depends on the hearing before changing it.',
          };
        }
        if (
          hearings.length > 1 &&
          !hearings.some(
            (row) => row.id === selected?.id && row.label?.length > 7 && contains(context, row.label),
          )
        ) {
          const common = /\b(?:hearing|trial|conference|mediation|arraignment|pagdinig)\b/gi;
          const labels = source.toLowerCase().match(common) || [];
          if (!labels.some((label) => contains(context, label) || contains(context, label + 's'))) continue;
          return {
            anchor,
            source,
            uncertain: true,
            reason: 'More than one event is active. Check whether this work refers to the changed setting.',
          };
        }
        return {
          anchor,
          source,
          reason:
            'The work concerns attendance or preparation for a hearing. Confirm that it depends on this setting.',
        };
      }
      if (d.kind === 'party') {
        if (background.test(context) && !caption.test(context)) continue;
        if (d.prior && norm(d.prior).length >= 4 && contains(text, d.prior)) {
          const anchor = phraseAnchor(text, d.prior);
          if (anchor)
            return {
              anchor,
              source,
              reason:
                'The record names the party identified in the earlier wording. Check the identity and caption.',
            };
        }
        if (nameCorrection.test(source) && d.proposed && contains(context, d.proposed)) continue;
        const relevant = roles(source),
          cited = roles(context);
        if (relevant.size && cited.size && ![...relevant].some((x) => cited.has(x))) continue;
        const authority =
          cited.size &&
          relevant.size &&
          text.match(
            /\b(?:authority|authori[sz]ation|signature|signatory|power of attorney|capacity to sign)\b/i,
          );
        if (authority)
          return {
            anchor: authority,
            source,
            uncertain: true,
            reason:
              'Check whether the authority to sign or act for that party depends on the former identity.',
          };
        const anchor = text.match(caption) || (cited.size && relevant.size ? text.match(delivery) : null);
        if (anchor)
          return {
            anchor,
            source,
            reason:
              'The change identifies a party. Check whether the caption or service instructions need updating.',
          };
        continue;
      }
      // A translation is a separate deliverable. Reference to the underlying
      // instrument alone is too weak to flag the work as translation-related.
      if (d.kind === 'document') {
        const statement = source.match(alternateStatement);
        if (statement && !past.test(context)) {
          const anchor = text.match(/\b(?:explanations?|affidavits?|sworn statements?)\b/i);
          if (anchor && contains(context, statement[1]))
            return {
              anchor,
              source,
              uncertain: true,
              reason:
                'The alternative calls for a statement from a person mentioned in this work. Check the identity, trigger and form before relying on it.',
            };
        }
        if (copy) {
          // An open, unqualified exhibit-preparation task is a possible
          // dependency. Never assert it includes this particular document.
          const prep =
            type === 'task' &&
            text.match(
              /^(?:prepare|organize|organise|assemble|collate|check) (?:the )?(?:exhibits|exhibit (?:list|inventory|binder)|documentary evidence)[.!]?$/i,
            );
          if (
            prep &&
            !/\b(?:only|unrelated|excluding|except|separate|another|archived|historical)\b/i.test(context)
          )
            return {
              anchor: prep,
              source,
              uncertain: true,
              reason:
                'The order calls for an original. Check whether this exhibit preparation includes the named document.',
            };
          const target = phraseAnchor(text, copy);
          if (
            target &&
            /\b(?:photocop(?:y|ies)|cop(?:y|ies)|reproductions?|scans?|duplicate|facsimile|tender|produce|bring|submit|exhibit|attach)\b/i.test(
              context,
            ) &&
            !past.test(context)
          )
            return {
              anchor: target,
              source,
              uncertain: true,
              reason:
                'The order rejects a copy and calls for an original. Check whether this work concerns the same instrument and form.',
            };
          continue;
        }
        // Completed historical work alone does not depend on a withdrawn
        // duty. Retain mixed passages with a present or future instruction.
        if (
          withdrawn &&
          /\b(?:reviewed|examined|inspected|audited|returned)\b/i.test(context) &&
          /\b(?:last (?:month|week|year)|previously|years? ago|in (?:19|20)\d{2})\b/i.test(context) &&
          !/\b(?:shall|must|will|now|still|bring|provide|produce|submit|present|deliver|prepare|pending|next|upcoming|require[sd]?)\b/i.test(
            context,
          )
        )
          continue;
        const translation = subjects.find(([name]) => name === 'translation');
        if (translation && !translation[1].test(context)) continue;
      }
      for (const name of names) {
        if (!contains(text, name)) continue;
        const anchor = phraseAnchor(text, name);
        if (anchor)
          return {
            anchor,
            source,
            uncertain: d.certainty === 'uncertain',
            reason: 'Both passages name the same document. ' + check.document,
          };
      }
      // A shared generic attachment or receipt label cannot identify the
      // subject when the original names a more specific document.
      if (
        names.length &&
        (conditionalPermission(source) ||
          (/\b(?:redact|attach|append)\b/i.test(source) && /\b(?:certification|certificate)\b/i.test(source)))
      )
        continue;
      if (withdrawn && withdrawn.size && !background.test(context)) {
        const matching = [...terms(text)].filter(([word]) => withdrawn.has(word));
        if (matching.length >= 2)
          return {
            anchor: matching[0][1],
            source,
            uncertain: true,
            reason:
              'This work shares wording with a possible withdrawal. Compare the exact requirement before revising it.',
          };
      }
      if (
        d.kind === 'amount' &&
        /\b(?:reimbursed|paid in full|fully paid|historical|unrelated|settled in full|archived|already paid|expense report)\b/i.test(
          context,
        )
      )
        continue;
      if (purpose && oldMoney) {
        const amounts = [...context.matchAll(currency)].map((m) => amountKey(m[0]));
        if (amounts.length && !amounts.includes(oldMoney)) continue;
        const exact = phraseAnchor(text, purpose);
        const purposeTerms = terms(purpose),
          sourceTerms = terms(source);
        const shared = [...terms(text)].filter(([key]) => sourceTerms.has(key));
        const secondary = shared.length >= 2 && shared.find(([key]) => purposeTerms.has(key));
        if (!exact && secondary) {
          // “Budget” and the same sum cannot reconcile two differently
          // qualified purposes. Allow a bare subject only as an uncertain hint.
          const before = text.slice(0, secondary[1].index);
          const modifier = before.match(/([\p{L}-]+)\s+$/u)?.[1]?.toLowerCase();
          if (modifier && !generic.test(modifier) &&
              !/^(?:a|an|in|on|of|at|to|for|per|by|as|re|check|pay|confirm|verify|prepare|review|budget)$/i.test(modifier) &&
              !purposeTerms.has(modifier.replace(/s$/, ''))) continue;
        }
        const anchor = exact || (amounts.includes(oldMoney) && secondary?.[1]);
        if (anchor && !past.test(context))
          return {
            anchor,
            source,
            uncertain: true,
            reason:
              'The work refers to the stated purpose of the revised amount. Check the budget and any related payment instructions.',
          };
        continue;
      }
      if (d.kind === 'amount' && oldMoney) {
        const anchor = [...text.matchAll(currency)].find((m) => amountKey(m[0]) === oldMoney);
        const recordSubjects = topics('amount', context);
        if (
          anchor &&
          (!subjects.length ||
            !recordSubjects.length ||
            subjects.some(([k]) => recordSubjects.some(([n]) => n === k)))
        )
          return {
            anchor,
            source,
            reason:
              'This record cites the earlier peso amount. Check the payment or obligation against the order.',
          };
      }
      for (const [name, pattern] of subjects) {
        if (name === 'testimony' && changedMode.test(source) && !event.test(context)) continue;
        const anchor = text.match(pattern);
        if (!anchor) continue;
        if (
          d.kind === 'amount' &&
          name === 'payment' &&
          (!oldMoney || ![...text.matchAll(currency)].some((m) => amountKey(m[0]) === oldMoney))
        )
          continue;
        if (d.kind === 'fact' && d.prior && !contains(text, d.prior) && /\d/.test(text)) continue;
        if (d.kind === 'amount') {
          const values = [...context.matchAll(currency)].map((m) => amountKey(m[0]));
          if (values.length && oldMoney && !values.includes(oldMoney)) continue;
          if (d.proposed && values.includes(amountKey(d.proposed))) continue;
        }
        if (d.certainty === 'uncertain' && d.kind === 'document')
          return {
            anchor,
            source,
            uncertain: true,
            reason: 'A conditional filing may affect this work. Check the trigger and any alternative.',
          };
        if (d.certainty === 'uncertain')
          return {
            anchor,
            source,
            uncertain: true,
            reason:
              'The amount is not verified. Compare the original with the ' +
              name +
              ' record before making a change.',
          };
        return { anchor, source, reason: 'Both passages concern ' + name + '. ' + check[d.kind] };
      }
    }
    return null;
  };
}
