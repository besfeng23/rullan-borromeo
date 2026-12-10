import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeOrder, suggestMatter} from '../preview/matter-impact.js';

const matter = {id:'case',file_ref:'RTC-2025-102',title:'Estate of Cruz',summary:'Hearing on 14 January 2027.'};
const hearing = {id:'hearing',case_id:matter.id,kind:'hearing',label:'Initial hearing',due:'2027-01-14',state:'confirmed',source:'Notice dated 23 October 2026'};
const task = {id:'prep',case_id:matter.id,kind:'task',label:'Prepare exhibits',due:'2027-01-10',state:'open',source:'Needed for the Jan. 14, 2027 appearance.'};
const draft = {id:'doc',case_id:matter.id,kind:'draft',title:'Motion',body:'Counsel will appear on 2027-01-14 at 10 a.m.'};
const detail = {cases:[matter], work:[hearing,task], entries:[draft]};
const text = 'Case RTC-2025-102. ORDER issued on December 29, 2026. The hearing previously set for January 14, 2027 is hereby RESET to January 28, 2027. SO ORDERED.';
const run = options => analyzeOrder({text,detail,...options});
const types = result => result.impacts.map(row=>row.type).sort();

test('an operative passage points at prior work and the active release without rewriting it',()=>{
  const releases = [
    {id:'published',case_id:'case',title:'Hearing',date:hearing.due,work_id:hearing.id},
    {id:'obsolete',case_id:'case',work_id:hearing.id,revoked_at:'2026-11-20'},
    {id:'other',case_id:'other',work_id:hearing.id},
  ];
  const before = structuredClone({detail,releases});
  const out = run({releases});
  assert.equal(out.selectedWorkId,hearing.id);
  assert.equal(out.oldDate,hearing.due);
  assert.equal(out.proposedDate,'2027-01-28');
  assert.equal(out.passage,'The hearing previously set for January 14, 2027 is hereby RESET to January 28, 2027.');
  assert.deepEqual(out.candidates,['2026-12-29',hearing.due,'2027-01-28']);
  assert.deepEqual(types(out),['brief','date','draft','release','task']);
  assert.equal(out.impacts.find(x=>x.type==='release').excerpt,hearing.due);
  assert.deepEqual(out.warnings,[]);
  assert.deepEqual({detail,releases},before);
  assert.ok(out.impacts.every(x=>x.id&&x.label&&x.reason&&x.excerpt));
});

test('unrelated work, ledger rows, completed tasks and prior years stay out',()=>{
  const result=run({detail:{...detail,
    work:[hearing,
      {...task,id:'same-day',label:'Pay lease',due:hearing.due,source:'Monthly rent'},
      {...task,id:'done',state:'done'},{...task,id:'cross-scope',case_id:'other'}],
    entries:[{...draft,id:'prior-year',body:'January 14, 2026'},{...draft,id:'fee',kind:'fee'},
      {...draft,id:'unrelated',body:'A different hearing was held on 15 January 2027.'},
      {...draft,id:'cross-scope',case_id:'other'}],
  }});
  assert.deepEqual(types(result),['brief','date']);
});

test('linked notes, non-date tasks and releases are detected once without text guesses',()=>{
  const linked = {id:'note',kind:'note',title:'Exhibits',body:'Use the revised index.'};
  const result=run({
    detail:{...detail,entries:[draft,linked],work:[hearing,{...task,source:'Counsel instruction'}]},
    links:[{workId:'hearing',type:'task',id:'prep'},{workId:'hearing',type:'note',id:'note'},
      {workId:'hearing',type:'draft',id:'doc'},{workId:'wrong-item',type:'release',id:'no'}],
    releases:[{id:'yes',title:'Hearing',body:'Please attend the hearing on 14 Jan 2027.'},{id:'no',title:'Other'}],
  });
  assert.deepEqual(types(result),['brief','date','draft','note','release','task']);
  assert.match(result.impacts.find(x=>x.id==='prep').reason,/Linked/);
  assert.equal(result.impacts.find(x=>x.type==='release').id,'yes');
});

test('a correctable suggestion never uses a name, partial identifier or ambiguous association',()=>{
  const other = {...matter,id:'other',file_ref:'RTC-2025-102A'};
  const cases = [matter,other];
  assert.equal(suggestMatter('Estate of Cruz',cases).caseId,null);
  assert.equal(suggestMatter('RTC-2025-102A',cases).caseId,'other');
  for (const suffix of ['-02','/4','J','5']) assert.equal(suggestMatter(matter.file_ref+suffix,[matter]).caseId,null);
  assert.equal(suggestMatter('A-'+matter.file_ref,[matter]).caseId,null);
  assert.equal(suggestMatter(text,cases).caseId,'case');
  assert.equal(suggestMatter('Order in rtc-2025-102.',cases).caseId,'case');
  assert.equal(suggestMatter(text+' RTC-2025-102A',cases).caseId,null);
  assert.equal(suggestMatter(text,[matter,{...matter,id:'second'}]).caseId,null);
  assert.equal(suggestMatter('G.R.   140(22) [AB]',[{id:'r',file_ref:'G.R. 140(22) [AB]'}]).caseId,'r');
  assert.equal(suggestMatter('GxRy 14022 A',[{id:'r',file_ref:'G.R. 140(22) [AB]'}]).caseId,null);
});

test('local, abbreviated, numeric and ISO formats match the same evidence',()=>{
  for (const [a,b] of [['14 Jan. 2027','Jan 28th, 2027'],['2027-01-14','2027-01-28'],
    ['14/01/2027','01/28/2027'],['January 14, 2027','28 January 2027'],
    ['ika-14 ng Enero 2027','28 Enero 2027'],['14-Jan-2027','28-Jan-2027']]){
    const source='The hearing is moved from '+a+' to '+b+'.';
    const out=run({text:source});
    assert.equal(out.oldDate,'2027-01-14',source);
    assert.equal(out.proposedDate,'2027-01-28',source);
    assert.equal(out.passage,source);
  }
  assert.equal(run({text:'Hearing reset to 29 February 2028.'}).proposedDate,'2028-02-29');
});

test('no deadline inferred from ambiguous, invalid, missing or disputed language',()=>{
  for (const note of ['Hearing is reset to 01/02/2027.','Hearing reset to 29 February 2027.',
    'Hearing reset to January 28.', 'The motion to reset to January 28, 2027 is denied.',
    'The hearing will not be moved to January 28, 2027.', 'Date of receipt is 28 January 2027.',
    'Within ten days of service.', 'Hearing tentatively reset to 28 January 2027.', '']){
    const out=run({text:note});
    assert.equal(out.proposedDate,null,note);
    assert.ok(out.warnings.length,note);
  }
  assert.match(run({text:'Comply within five days from receipt.'}).warnings.join(' '),/No deadline was calculated/);
  assert.match(run({text:'[illegible] Hearing reset to 2027-01-28.'}).warnings.join(' '),/unreadable/);
});

test('two possible changes need isolation, an issue date is never the earlier hearing',()=>{
  const out=run({text:'Issued on 2 January 2027. The hearing is hereby reset to 28 January 2027.'});
  assert.equal(out.oldDate,null);
  assert.equal(out.selectedWorkId,null);
  assert.equal(out.proposedDate,'2027-01-28');
  const two=run({text:text+' The conference is moved from 20 February 2027 to 25 February 2027.'});
  assert.equal(two.proposedDate,null);
  assert.equal(two.oldDate,null);
  assert.match(two.warnings.join(' '),/More than one/);
});

test('docket conflicts, manual corrections and incomplete results stay visible',()=>{
  const another = {...hearing,id:'parallel'};
  const sameDay={...detail,work:[hearing,another]};
  const conflict=run({detail:sameDay});
  assert.equal(conflict.selectedWorkId,null);
  assert.match(conflict.warnings.join(' '),/Several docket/);
  assert.equal(run({detail:sameDay,selectedWorkId:another.id}).selectedWorkId,another.id);
  const correction=run({selectedWorkId:'hearing',newDate:'2027-02-20',oldDate:'2026-01-04'});
  assert.equal(correction.proposedDate,'2027-02-20');
  assert.equal(correction.oldDate,hearing.due);
  assert.match(correction.warnings.join(' '),/differs/);
  assert.match(correction.warnings.join(' '),/manually/);
  assert.equal(run({selectedWorkId:'unavailable'}).selectedWorkId,null);
  assert.equal(run({newDate:'2027-02-29'}).proposedDate,null);
  assert.ok(run({detail:{...detail,entry_count:1000}}).warnings.some(x=>x.includes('missing')));
  assert.deepEqual(run({detail:{...detail,cases:[matter,{id:'wrong'}]}}).impacts,[]);
});

test('long passages and excerpts preserve exact source slices and explicit location',()=>{
  const input='Preface '.repeat(180)+text+' Read more. '.repeat(140);
  const body='a '.repeat(3000)+'14 Jan 2027'+' z'.repeat(1000);
  const out=run({text:input,detail:{...detail,entries:[{...draft,body}]}});
  const excerpt=out.impacts.find(x=>x.type==='draft').excerpt;
  assert.ok(input.includes(out.passage));
  assert.ok(out.passage.length<=700);
  assert.ok(body.includes(excerpt));
  assert.match(excerpt,/14 Jan 2027/);
  assert.ok(excerpt.length<=220);
});

test('a year or day in the source is not a matching matter number',()=>{
  const onlyYear=[{id:'r',file_ref:'2027'}];
  assert.equal(suggestMatter('Hearing on 14 January 2027.',onlyYear).caseId,null);
  assert.equal(suggestMatter('Hearing on 14 January 2027. Case No. 2027.',onlyYear).caseId,'r');
  assert.equal(suggestMatter('Case ABC.12',[{id:'r',file_ref:'ABC'}]).caseId,null);
});

test('commas, inverted phrases, alternative dates and multiple-day settings',()=>{
  for (const text of ['Hearing moved from January 14, 2027, to January 28, 2027.',
    'Hearing moved to January 28, 2027 instead of January 14, 2027.']){
    const out=run({text});
    assert.equal(out.oldDate,hearing.due);
    assert.equal(out.proposedDate,'2027-01-28');
    assert.equal(out.passage,text);
  }
  for (const connector of ['or','and','through','–','to']){
    const out=run({text:'Conference moved to January 28, 2027 '+connector+' January 29, 2027.'});
    assert.equal(out.proposedDate,null);
    assert.match(out.warnings.join(' '),/alternative date/);
  }
});

test('a coinciding deadline is not selected as a hearing and prior proposals stay qualified',()=>{
  const mismatch=run({detail:{...detail,work:[{...hearing,kind:'deadline'}]}});
  assert.equal(mismatch.selectedWorkId,null);
  assert.match(mismatch.warnings.join(' '),/different kind/);
  const prior=run({detail:{...detail,work:[{...hearing,state:'proposed'}]}});
  assert.match(prior.warnings.join(' '),/still proposed/);
});
