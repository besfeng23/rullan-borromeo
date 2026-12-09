import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createReviewFixture } from '../scripts/review-fixture.mjs';
import { validateRecoverySnapshot } from '../preview/portal-backup.js';
import { analyzeOrder } from '../preview/matter-impact.js';

const code = expected => error => error.code === expected;
describe('matter change review · migrated PostgreSQL with authenticated and anonymous roles', {concurrency:false}, () => {
  let f, owner, other, client, caseId, workId, draftId, fileId, fileHash, taskId, as, passage;
  before(async () => {
    f=await createReviewFixture();
    ({owner,other,client,caseId,workId,draftId,fileId,fileHash,taskId,as,passage}=f);
  });
  after(async()=>{await f?.pg.close();});
  const review=(op,payload={},actor=owner,scope='live',aal='aal2')=>
    as(actor,'SELECT public.calibugan_portal_review($1,$2,$3)',[scope,op,payload],aal);
  const detail=()=>review('detail',{caseId});
  const command=(fields={})=>({caseId,requestId:randomUUID(),confirmed:true,...fields});
  const propose=(frame,extra={})=>command({
    frame:frame.frame, fileId,fileHash,workId,locator:'Page 1', passage,uncertainty:'Confirm service separately.',
    summary:'The hearing is reset to January 28, 2027.',newDate:'2027-01-28',
    impacts:analyzeOrder({...frame,text:passage}).impacts,...extra,
  });
  const approve=(p,extra={})=>command({
    changeId:p.requestId,version:1,decision:'approve',reason:'Checked the original order.',
    summary:p.summary,newDate:p.newDate,assignee:owner,task:'Update the appearance notice.',due:'2027-01-20',...extra,
  });
  const publish=(confirmed=true)=>as(owner,`SELECT public.calibugan_portal_publish_case(
    'live',$1,'milestone','Initial hearing','Please check the confirmed setting.',$2,$3,NULL,NULL,$4,$5)`,
    [client,caseId,workId,confirmed,randomUUID()]);
  const clientView=()=>as(client,"SELECT public.calibugan_portal_client('live')");
  const workspace=()=>as(owner,"SELECT public.calibugan_portal_team('live','detail',$1)",[{caseId}]);
  const dependency=()=>command({workId,type:'draft',target:draftId});

  test('MFA, current factor, author, scope, owner and SQL execution privileges are independently checked',async()=>{
    for(const [who,scope,aal] of [[null], [client], [other], [owner,'review'], [owner,'live','aal1']])
      await assert.rejects(review('detail',{caseId},who,scope,aal),code('42501'));
    assert.deepEqual((await review('queue',{},other)).items,[]);
    await assert.rejects(review('queue',{},client),code('42501'));
    for(const table of ['matter_changes','matter_findings','matter_links','matter_log'])
      await assert.rejects(as(owner,'SELECT * FROM calibugan_portal.'+table),code('42501'));
    await assert.rejects(as(owner,"SELECT calibugan_portal.review_frame('live',$1)",[caseId]),code('42501'));
    await f.pg.query("UPDATE auth.mfa_factors SET status='unverified' WHERE user_id=$1",[owner]);
    try {await assert.rejects(detail(),code('42501'));}
    finally {await f.pg.query("UPDATE auth.mfa_factors SET status='verified' WHERE user_id=$1",[owner]);}
    assert.equal((await detail()).ownerId,owner);
  });

  test('source hash, confirmation, valid matter children, complete projection and changed request protection',async()=>{
    const v=await detail();
    assert.equal(v.incomplete,false);
    assert.equal(v.detail.files[0].id,fileId);
    assert.equal(v.fileHashes[fileId],fileHash);
    assert.equal(v.detail.files[0].can_download,true);
    assert.deepEqual(v.cleanFiles,[],'legacy access is not clean scan evidence');
    for(const [overrides,expected] of [
      [{confirmed:false},'42501'], [{frame:'bad'},'40001'],[{fileId:randomUUID()},'42501'],
      [{fileHash:'0'.repeat(64)},'42501'], [{newDate:'2027-01-14'},'22023'],
      [{workId:null},'22023'],[{workId:taskId},'22023'],[{impacts:[{type:'draft',id:randomUUID()}]},'42501'],
      [{impacts:[{type:'note',id:draftId}]},'42501'],[{impacts:Array(101).fill({})},'22023'],
    ]) await assert.rejects(review('propose',propose(v,overrides)),code(expected));
    for(const newDate of ['infinity','tomorrow','01/28/2027','2027-1-28','2027-01-28 00:00:00'])
      await assert.rejects(review('propose',propose(v,{newDate})),code('22023'),newDate);
    assert.equal((await detail()).changeCount,0);
    const link=dependency();
    await assert.rejects(review('link',{...link,target:randomUUID()}),code('42501'));
    await assert.rejects(review('link',link,other),code('42501'));
    const result=await review('link',link);
    assert.deepEqual(await review('link',link),result);
    await assert.rejects(review('link',{...link,type:'task',target:taskId}),code('23505'));
    assert.equal((await detail()).links.length,1);
    await assert.rejects(review('propose',propose(v)),code('40001'));
    await review('unlink',dependency());
    assert.deepEqual((await detail()).links,[]);
  });

  test('a changed source projection blocks approval; rejection preserves the previous matter',async()=>{
    const first=await detail(),p=propose(first);
    const receipt=await review('propose',p);
    assert.deepEqual(await review('propose',p),receipt);
    await assert.rejects(review('propose',{...p,summary:'Changed payload'}),code('23505'));
    await assert.rejects(review('propose',{...p,requestId:randomUUID(),locator:'  PAGE 1 '}),code('23505'));
    const waiting=await detail();
    assert.equal(waiting.changeCount,1);
    assert.equal(waiting.changes[0].status,'pending');
    assert.deepEqual(waiting.detail.cases,first.detail.cases);
    assert.deepEqual(await clientView(),[]);
    await assert.rejects(review('resolve',command({version:1,changeId:p.requestId,findingId:waiting.findings[0].id,reason:'Premature'})),code('40001'));
    await review('link',dependency());
    await assert.rejects(review('decide',approve(p)),code('40001'));
    await assert.rejects(review('decide',approve(p,{decision:'reject',reason:''})),code('22023'));
    const rejection=approve(p,{decision:'reject',reason:'Source context changed. Recheck.'});
    assert.equal((await review('decide',rejection)).status,'rejected');
    const v=await detail();
    assert.equal(v.changes[0].version,2);
    assert.ok(v.findings.every(x=>x.resolved_at));
    assert.deepEqual(v.detail.cases,first.detail.cases);
    assert.deepEqual(v.detail.work,first.detail.work);
    assert.deepEqual((await review('queue')).items,[]);
  });

  test('approval, assignment and old client release withdrawal are atomic and versioned',async()=>{
    await assert.rejects(publish(false),code('42501'));
    const old=await publish();
    assert.equal((await clientView())[0].date,'2027-01-14');
    const initial=await detail(),p=propose(initial);
    p.impacts=p.impacts.filter(x=>x.type!=='draft'); // Explicitly linked work survives omission.
    await review('propose',p);
    const pending=await detail(),q=await review('queue');
    assert.equal(q.items.length,1);
    assert.equal(q.items[0].remaining,5);
    assert.equal(q.items[0].id,p.requestId);
    assert.equal(q.measures.rejected,1);
    assert.ok(pending.findings.some(x=>x.change_id===p.requestId&&x.target===draftId&&x.kind==='draft'));
    await assert.rejects(review('decide',approve(p,{version:2})),code('40001'));
    for(const key of ['newDate','due']) for(const date of ['tomorrow','infinity','01/28/2027'])
      await assert.rejects(review('decide',approve(p,{[key]:date})),code('22023'),key+' '+date);
    await assert.rejects(review('decide',approve(p),client),code('42501'));
    await assert.rejects(review('decide',approve(p,{assignee:other})),code('42501'));
    await assert.rejects(review('decide',approve(p,{assignee:client})),code('42501'));
    const untouched=await detail();
    assert.deepEqual(untouched.detail.cases,initial.detail.cases);
    assert.deepEqual(untouched.detail.work,initial.detail.work);
    assert.equal((await clientView())[0].id,old);
    assert.deepEqual((await workspace()).tasks,[]);
    // Simulate a provider-side change after proposal. Keep the same file ID and byte count.
    const altered=Buffer.from(f.bytes);
    altered[altered.indexOf('January 28')+9]=55;
    await f.pg.query('UPDATE calibugan_portal.office_files SET content=$2 WHERE id=$1',[fileId,altered]);
    try {await assert.rejects(review('decide',approve(p)),code('42501'));}
    finally {await f.pg.query('UPDATE calibugan_portal.office_files SET content=$2 WHERE id=$1',[fileId,f.bytes]);}
    const decision=approve(p,{summary:'Hearing moved to January 28, 2027. Confirm service separately.'});
    const accepted=await review('decide',decision);
    assert.equal(accepted.status,'corrected');
    assert.deepEqual(await review('decide',decision),accepted);
    await assert.rejects(review('decide',{...decision,reason:'Changed after review.'}),code('23505'));
    await assert.rejects(review('decide',approve(p)),code('40001'));
    const current=await detail(),change=current.changes.find(x=>x.id===p.requestId);
    assert.equal(change.version,2);
    assert.equal(change.previous_summary,initial.detail.cases[0].summary);
    assert.equal(change.accepted_summary,decision.summary);
    assert.equal(change.passage,passage);
    assert.equal(change.prior_date,'2027-01-14');
    assert.equal(change.accepted_date,'2027-01-28');
    assert.equal(change.file_hash,fileHash);
    assert.equal(current.detail.cases[0].summary,decision.summary);
    const w=current.detail.work.find(x=>x.id===workId);
    assert.equal(w.due,'2027-01-28');
    assert.equal(w.state,'confirmed');
    assert.ok(w.source.includes(passage));
    assert.deepEqual(await clientView(),[],'the replacement is not published by approving internal work');
    const team=await workspace();
    assert.equal(team.tasks.length,1);
    assert.equal(team.tasks[0].id,accepted.taskId);
    const q2=await review('queue');
    assert.equal(q2.items[0].remaining,3);
    assert.equal(q2.measures.corrected,1);
    assert.equal(q2.measures.approved,1);
    assert.deepEqual((await review('queue',{},other)).items,[]);
    const published=await publish();
    const shown=await clientView();
    assert.equal(shown.length,1);
    assert.equal(shown[0].id,published);
    assert.equal(shown[0].date,'2027-01-28');
    assert.ok(!JSON.stringify(shown).includes(passage));
    assert.ok(!JSON.stringify(shown).includes(decision.summary));
    await as(owner,"SELECT public.calibugan_portal_revoke('live',$1,true)",[published]);
    assert.deepEqual(await clientView(),[]);
  });

  test('finding resolution preserves draft history and closes only after every pending item is reviewed',async()=>{
    const initial=await detail(), change=initial.changes.find(x=>x.status==='corrected');
    const unresolved=initial.findings.filter(x=>x.change_id===change.id&&!x.resolved_at);
    const draft=unresolved.find(x=>x.kind==='draft');
    const replacement='Counsel will appear at the hearing on January 28, 2027.';
    const resolve=command({version:change.version,changeId:change.id,findingId:draft.id,reason:'Prepared a revised notice.',replacement});
    await assert.rejects(review('resolve',{...resolve,findingId:unresolved.find(x=>x.kind==='task').id}),code('22023'));
    const done=await review('resolve',resolve);
    assert.deepEqual(await review('resolve',resolve),done);
    assert.ok(done.replacement);
    const next=await detail();
    assert.equal(next.detail.entries.find(x=>x.id===done.replacement).body,replacement);
    assert.equal(next.detail.entries.find(x=>x.id===draftId).body,initial.detail.entries.find(x=>x.id===draftId).body);
    assert.ok(next.links.some(x=>x.id===done.replacement&&x.workId===workId));
    await assert.rejects(review('resolve',{...resolve,requestId:randomUUID()}),code('40001'));
    let version=change.version+1;
    for(const finding of unresolved.filter(x=>x.kind!=='draft'))
      await review('resolve',command({version:version++,changeId:change.id,findingId:finding.id,reason:'Checked against the revised order.'}));
    assert.deepEqual((await review('queue')).items,[]);
    assert.ok((await detail()).findings.every(x=>x.resolved_at));
    assert.deepEqual(await clientView(),[]);
  });

  test('a non-date change can be approved without fabricating a deadline',async()=>{
    const initial=await detail(),p=propose(initial,{locator:'Page 1, annotation',workId:null,newDate:null,impacts:[],summary:'Reviewed the notice in chambers.'});
    await review('propose',p);
    const result=await review('decide',approve(p,{due:null}));
    assert.equal(result.status,'accepted');
    const next=await detail();
    assert.deepEqual(next.detail.work.filter(x=>x.kind!=='task'),initial.detail.work.filter(x=>x.kind!=='task'));
    assert.equal(next.detail.work.find(x=>x.id===result.taskId).due,null);
    assert.equal(next.detail.work.find(x=>x.id===result.taskId).state,'assigned');
    assert.equal(next.detail.cases[0].summary,p.summary);
    assert.deepEqual(await clientView(),[]);
  });

  test('an assigned associate sees only the resulting action until matter access is revoked',async()=>{
    const team=(op,body,actor=owner)=>as(actor,"SELECT public.calibugan_portal_team('live',$1,$2)",[op,body]);
    const grant=await team('grant',command({email:'other@example.test',role:'associate'}));
    const p=propose(await detail(),{locator:'Page 1, further instruction',workId:null,newDate:null,impacts:[],summary:'Private review of the updated notice.'});
    await review('propose',p);
    const d=approve(p,{assignee:other,grantId:grant.grantId,task:'Arrange a conference with counsel.'});
    const result=await review('decide',d);
    const assigned=await team('list',{},other);
    assert.equal(assigned.tasks.length,1);
    assert.equal(assigned.tasks[0].id,result.taskId);
    assert.equal(assigned.tasks[0].label,d.task);
    for(const privateValue of [p.summary,p.passage,p.fileHash,d.reason])
      assert.ok(!JSON.stringify(assigned).includes(privateValue));
    await assert.rejects(review('detail',{caseId},other),code('42501'));
    await team('revoke',command({grantId:grant.grantId}));
    assert.deepEqual((await team('list',{},other)).tasks,[]);
    assert.deepEqual(await clientView(),[]);
  });

  test('a change-bound client release is explicit, current and safe to retry',async()=>{
    const current=await detail(), change=current.changes.find(x=>x.status==='corrected');
    const body='The revised date is confirmed. Please arrive fifteen minutes early.';
    const p=command({changeId:change.id,expectedDate:change.accepted_date,recipient:client,recipientName:current.recipient.name,matterTitle:current.detail.cases[0].title,body});
    await assert.rejects(review('publish',{...p,confirmed:false}),code('42501'));
    await assert.rejects(review('publish',p,client),code('42501'));
    await assert.rejects(review('publish',p,other),code('42501'));
    await assert.rejects(review('publish',{...p,recipient:other}),code('40001'));
    await assert.rejects(review('publish',{...p,expectedDate:'2027-01-14'}),code('40001'));
    assert.deepEqual(await clientView(),[]);
    const result=await review('publish',p);
    assert.deepEqual(await review('publish',p),result);
    await assert.rejects(review('publish',{...p,body:'A different message.'}),code('23505'));
    const released=await clientView();
    assert.equal(released.length,1);
    assert.deepEqual(result,{id:released[0].id,changeId:change.id});
    assert.equal(released[0].date,change.accepted_date);
    assert.equal(released[0].body,body);
    assert.equal(released[0].kind,'milestone');
    assert.ok(!JSON.stringify(released).includes(change.accepted_summary));
    assert.ok(!JSON.stringify(released).includes(passage));
    // A fresh office revision invalidates both the earlier release and any open release dialog.
    const act=(action,payload)=>as(owner,"SELECT public.calibugan_portal_office_action('live',$1,$2)",[action,payload]);
    await act('work.revise',{id:workId,caseId,expected:'confirmed',due:'2027-02-11',source:'Subsequent order.'});
    assert.deepEqual(await clientView(),[]);
    await assert.rejects(review('publish',{...p,requestId:randomUUID()}),code('40001'));
    await act('work.transition',{id:workId,caseId,expected:'proposed',state:'confirmed',reason:'Confirmed the subsequent order.'});
    await assert.rejects(review('publish',{...p,requestId:randomUUID()}),code('40001'));
    await assert.rejects(review('publish',{...p,requestId:randomUUID(),expectedDate:'2027-02-11'}),code('40001'));
    // The setting subsequently returns to the same date, but the underlying
    // order and confirmation are different. A stale dialog must still lose.
    await act('work.revise',{id:workId,caseId,expected:'confirmed',due:p.expectedDate,source:'A later order reinstates that date.'});
    await act('work.transition',{id:workId,caseId,expected:'proposed',state:'confirmed',reason:'The later order was verified.'});
    await assert.rejects(review('publish',{...p,requestId:randomUUID()}),code('40001'));
    await review('publish',p);
    assert.deepEqual(await clientView(),[],'replaying the original receipt must never restore revoked access');
  });

  test('the owner recovery projection includes all decisions, follow-up history and replacements',async()=>{
    const exportMatter=actor=>as(actor,"SELECT public.calibugan_portal_export_matter('live',$1)",[caseId]);
    const snapshot=await exportMatter(owner);
    validateRecoverySnapshot(snapshot);
    const data=await detail(),h=snapshot.reviewHistory;
    assert.equal(h.counts.matter_changes,data.changeCount);
    assert.equal(h.counts.matter_findings,data.findings.length);
    assert.equal(h.counts.team_tasks,(await workspace()).tasks.length);
    assert.ok(h.matter_changes.some(x=>x.status==='corrected'&&x.file_hash===fileHash));
    assert.ok(h.matter_findings.some(x=>x.kind==='draft'&&x.replacement));
    assert.equal(snapshot.counts.reviewRows,Object.values(h.counts).reduce((n,x)=>n+x,0));
    for(const actor of [client,other])await assert.rejects(exportMatter(actor),code('42501'));
  });

  test('an owner cannot strand unresolved changes or assignments by closing the matter',async()=>{
    const close=()=>as(owner,"SELECT public.calibugan_portal_office_action('live','case.transition',$1)",[{caseId,expected:'engaged',stage:'closed',reason:'Proposed closure'}]);
    await assert.rejects(close(),code('PRV01'));
    assert.equal((await detail()).detail.cases[0].stage,'engaged');
  });

  test('incomplete data cannot be treated as an authoritative empty result',async()=>{
    const v=await detail();
    await f.pg.query(`INSERT INTO calibugan_portal.office_entries(id,scope,owner_id,case_id,kind,title,body)
      SELECT gen_random_uuid(),'live',$1,$2,'note','Synthetic coverage '||i,'Coverage check' FROM generate_series(1,501) AS i`,[owner,caseId]);
    const clipped=await detail();
    assert.ok(clipped.detail.entry_count>clipped.detail.entries.length);
    assert.equal(clipped.incomplete,true);
    await assert.rejects(review('propose',propose(clipped,{locator:'Page 1, clipped'})),code('40001'));
    assert.equal((await detail()).changeCount,v.changeCount);
  });
});
