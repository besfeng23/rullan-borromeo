import assert from "node:assert/strict";
import { randomUUID as uid, createHash } from "node:crypto";
import { test } from "node:test";
import { stagedMatterSql } from "../scripts/stage-matter-sql.mjs";
import { createReviewFixture } from "../scripts/review-fixture.mjs";
import { matterCommand } from "../app/matter-review.mjs";
import { validateRecoverySnapshot } from "../preview/portal-backup.js";
import { restoreRecoveryInMemory } from "../scripts/verify-portal-backup.mjs";

const fail = code => e => e.code === code;
async function practice(t) {
  const f = await createReviewFixture();
  t.after(() => f.pg.close());
  const { owner, client, caseId, as } = f;
  const review = (op, p, user = owner) => as(user, "SELECT public.calibugan_portal_review('live',$1,$2)", [op,p]);
  const detail = () => review('detail',{caseId});
  const api = (action, payload, signal) => matterCommand({ action, payload, op:"office.review", scope:"live" }, {
    signal, rpc(name, args) {
      assert.equal(name,'review');
      assert.equal(args.s,'live');
      return review(args.op,args.b);
    },
  });
  const command = fields => ({ confirmed:true, requestId:uid(), caseId, ...fields });
  const proposal = async (data = {}) => command({
    fileHash:f.fileHash, fileId:f.fileId, locator:'Page 1, line 2', passage:f.passage, frame:(await detail()).frame,
    workId:f.workId, newDate:'2027-01-28', summary:'The initial hearing moves to 28 January.', impacts:[], ...data
  });
  const approval = (p, data = {}) => command({
    changeId:p.requestId, version:1, decision:'approve', summary:p.summary, newDate:p.newDate, assignee:owner,
    reason:'Checked against the original document.', task:'Check witness availability.', ...data,
  });
  const inbox = () => as(client,"SELECT public.calibugan_portal_client('live')");
  const original = async (text) => {
    const fileId=uid(), bytes=Buffer.from('%PDF-1.5\n% Synthetic test document\n'+text+'\n%%EOF\n');
    await f.pg.query("INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content) VALUES($1,'live',$2,$3,'Amended order.pdf','application/pdf',$4)",[fileId,owner,caseId,bytes]);
    return { fileId, fileHash:createHash('sha256').update(bytes).digest('hex'), passage:text };
  };
  const backup = () => as(owner,"SELECT public.calibugan_portal_export_matter('live',$1)",[caseId]);
  return { ...f, review, detail, api, command, proposal, approval, inbox, original, backup };
}

test('defer retains evidence, reason and an open queue entry, and repeated approval cannot duplicate follow-through',async t=>{
  const {api,review,command,proposal,approval,detail,client,other,backup,bytes,fileId,inbox}=await practice(t);
  const before=await detail();
  assert.deepEqual(before.recipient,{id:client,name:'Fictional client'});
  const p=await proposal({receivedOn:'2025-01-01',sourceChannel:'email',sourceVersion:'signed copy, v2'});
  await assert.rejects(api('propose',p,AbortSignal.abort()),e=>e.status===409);
  assert.equal((await detail()).changeCount,0);
  await api('propose',p);
  const pause=command({changeId:p.requestId,version:1,decision:'defer',reason:'Please verify the page with the clerk.'});
  for(const actor of [client,other]) await assert.rejects(review('decide',pause,actor),fail('42501'));
  await assert.rejects(review('decide',{...pause,reason:'\n\t'}),fail('22023'));
  const result=await api('decide',pause);
  assert.equal(result.status,'deferred');
  assert.deepEqual(await api('decide',pause),result);
  const deferred=await detail(), x=deferred.changes[0];
  assert.equal(x.status,'pending'); assert.equal(x.version,2); assert.equal(x.decided_at,null);
  assert.equal(x.received_on,p.receivedOn);assert.equal(x.source_version,p.sourceVersion);assert.equal(x.source_channel,p.sourceChannel);
  assert.equal(x.deferrals.length,1); assert.equal(x.deferrals[0].reason,pause.reason);
  const queue=await review('queue',{});
  assert.equal(queue.items[0].deferred_at,x.deferrals[0].at);
  assert.equal(queue.items[0].deferred_reason,pause.reason);
  assert.equal(queue.measures.approved,0);
  assert.deepEqual(deferred.detail.work,before.detail.work);
  assert.deepEqual(deferred.detail.cases,before.detail.cases);
  assert.deepEqual(await inbox(),[]);
  await assert.rejects(api('decide',approval(p)),fail('40001'));
  const approval2=approval(p,{version:2});
  const approved=await api('decide',approval2);
  assert.deepEqual(await api('decide',approval2),approved);
  const copy=await backup();
  assert.equal(copy.reviewHistory.version,2);
  assert.equal(copy.reviewHistory.matter_changes[0].deferrals[0].reason,pause.reason);
  assert.equal(copy.reviewHistory.team_tasks.length,1);
  const receipt=await restoreRecoveryInMemory({snapshot:copy,files:new Map([[fileId,bytes]])});
  assert.equal(receipt.restoredPermissions,0); assert.equal(receipt.activeReleases,0);
  assert.deepEqual(receipt.reviewHistory.counts,copy.reviewHistory.counts);
  for(const damage of [
    h=>{h.matter_changes[0].deferrals=[];},
    h=>{h.matter_changes[0].deferrals[0].grantId=uid();},
    h=>{h.matter_findings[0].source='Unrelated quotation';},
    h=>{h.matter_changes[0].supersedes=p.requestId;},
  ]){const c=structuredClone(copy);damage(c.reviewHistory);assert.throws(()=>validateRecoverySnapshot(c));}
});

test('direct submissions must match both quotations, the dependency type, and the original matter',async t=>{
  const {review,proposal,draftId,detail}=await practice(t);
  const p=await proposal(), paired={type:'draft',id:draftId,label:'Notice of appearance',excerpt:'Counsel will appear',
    source:'hearing previously set',reason:'Check this appearance.',connection:'inferred'};
  for(const edit of [{source:undefined,connection:undefined},{source:'not mentioned here'},{source:''},{excerpt:''},{excerpt:'Invented record text'},{connection:'explicit'},{connection:'proven'}]) {
    await assert.rejects(review('propose',{...p,impacts:[{...paired,...edit}]}),fail('22023'));
  }
  for(const edit of [{receivedOn:'2999-01-01'},{receivedOn:'yesterday'},{sourceChannel:'service'},{sourceVersion:'bad\nversion'}])
    await assert.rejects(review('propose',{...p,...edit}),fail('22023'));
  assert.equal((await detail()).changeCount,0);
  await review('propose',{...p,impacts:[paired]});
  const [flag]=(await detail()).findings;
  assert.equal(flag.connection,'inferred');assert.equal(flag.source,paired.source);assert.equal(flag.excerpt,paired.excerpt);
});

test('the current order can reverse an earlier date across fresh sessions without reviving its release or changing another docket item',async t=>{
  const {review,api,command,proposal,approval,detail,original,client,inbox,taskId,workId,backup}=await practice(t);
  const p=await proposal();
  await api('propose',p);
  await api('decide',approval(p));
  const publish=command({changeId:p.requestId,recipient:client,matterTitle:'Estate of Cruz',recipientName:'Fictional client',expectedDate:p.newDate,body:'The hearing will be on January 28.'});
  await assert.rejects(api('publish',{...publish,recipientName:'Someone else'}),fail('40001'));
  await assert.rejects(api('publish',{...publish,matterTitle:'An earlier title'}),fail('40001'));
  await assert.rejects(review('publish',{...publish,matterTitle:null}),fail('40001'));
  await assert.rejects(review('publish',{...publish,recipientName:null}),fail('40001'));
  await api('publish',publish);
  const previous=await detail(), first=(await inbox())[0];
  const amended=await original('The hearing on January 28, 2027 is reset to January 14, 2027.');
  const second=await proposal({...amended,newDate:'2027-01-14',summary:'Reinstated hearing.',sourceVersion:'Amended order'});
  await assert.rejects(review('propose',{...second,supersedes:uid()}),fail('40001'));
  await assert.rejects(review('propose',{...second,supersedes:p.requestId,workId:null,newDate:null}),fail('40001'));
  await api('propose',second);
  assert.equal((await inbox())[0].id,first.id);
  const pending=(await detail()).changes.find(x=>x.id===second.requestId);
  assert.equal(pending.supersedes,p.requestId);
  await api('decide',approval(second));
  const after=await detail(), prior=after.changes.find(x=>x.id===p.requestId);
  assert.equal(prior.superseded_by,second.requestId);assert.equal(prior.release_current,false);assert.equal(prior.accepted_date,p.newDate);
  assert.equal(after.detail.work.find(x=>x.id===workId).due,'2027-01-14');
  assert.deepEqual(after.detail.work.find(x=>x.id===taskId),previous.detail.work.find(x=>x.id===taskId));
  assert.deepEqual(await inbox(),[]);
  await assert.rejects(api('publish',{...publish,requestId:uid()}),fail('40001'));
  await api('publish',publish);
  assert.deepEqual(await inbox(),[]);
  const revised=command({changeId:second.requestId,recipient:client,matterTitle:'Estate of Cruz',recipientName:'Fictional client',expectedDate:second.newDate,body:'The new order reinstates January 14.'});
  await api('publish',revised);
  assert.deepEqual((await inbox()).map(x=>x.body),[revised.body]);
  validateRecoverySnapshot(await backup());
});

test('a non-date correction withdraws only the specific approved text release and records its replacement',async t=>{
  const {api,review,command,proposal,approval,detail,client,as,caseId,owner,original,inbox,backup}=await practice(t);
  const text=await original('Respondent must produce a certified copy of the deed of sale.');
  const p=await proposal({...text,workId:null,newDate:null,summary:'Produce the certified deed.'});
  await api('propose',p);
  await api('decide',approval(p,{task:'Check for certified copy.'}));
  assert.equal((await detail()).changes[0].release_current,true);
  const pub=command({expectedDate:null,recipient:client,matterTitle:'Estate of Cruz',recipientName:'Fictional client',body:'Please locate a certified copy.',changeId:p.requestId});
  const old=await api('publish',pub);
  assert.equal((await inbox())[0].kind,'update');
  const other=await as(owner,"SELECT public.calibugan_portal_publish_case('live',$1,'update','Separate message','The office will call.',$2,NULL,NULL,NULL,true,$3)",[client,caseId,uid()]);
  const amended=await original('The requirement to produce the deed of sale is waived.');
  const next=await proposal({...amended,workId:null,newDate:null,supersedes:p.requestId,summary:'The certified copy is no longer required.'});
  await api('propose',next);
  const flagged=(await detail()).findings.find(f=>f.change_id===next.requestId&&f.target===old.id);
  assert.equal(flagged.connection,'explicit');assert.equal(flagged.excerpt,pub.body);
  await api('decide',approval(next,{task:'Confirm receipt of revised document list.'}));
  assert.deepEqual((await inbox()).map(x=>x.id),[other]);
  assert.ok((await detail()).findings.find(x=>x.id===flagged.id).resolved_at);
  await assert.rejects(api('publish',{...pub,requestId:uid()}),fail('40001'));
  await assert.rejects(review('propose',await proposal({...next,requestId:uid(),frame:(await detail()).frame,locator:'Para 2'})),fail('40001'));
  const copy=await backup();
  validateRecoverySnapshot(copy);
  const cycle=structuredClone(copy);
  cycle.reviewHistory.matter_changes.find(x=>x.id===p.requestId).supersedes=next.requestId;
  assert.throws(()=>validateRecoverySnapshot(cycle));
});

test('a newly added original and a revoked then regranted assignee each invalidate a stale approval',async t=>{
  const {api,review,proposal,approval,command,original,as,owner,other,detail}=await practice(t);
  const p=await proposal();await api('propose',p);await original('New incoming information.');
  await assert.rejects(api('decide',approval(p)),fail('40001'));
  await api('decide',approval(p,{decision:'reject'}));
  const team=(op,b)=>as(owner,"SELECT public.calibugan_portal_team('live',$1,$2)",[op,b]);
  const grant=()=>team('grant',command({email:'other@example.test',role:'associate'}));
  const prior=await grant(), next=await proposal();
  await api('propose',next);
  await team('revoke',command({grantId:prior.grantId}));
  const fresh=await grant();
  await assert.rejects(api('decide',approval(next,{assignee:other,grantId:prior.grantId})),fail('40001'));
  assert.equal((await detail()).detail.cases[0].summary,'The initial hearing is scheduled for January 14, 2027.');
  assert.deepEqual((await team('list',{})).tasks,[]);
  assert.equal((await review('queue',{})).items.length,1);
  await api('decide',approval(next,{assignee:other,grantId:fresh.grantId}));
  assert.equal((await team('list',{})).tasks.length,1);
});

test('upgrade preserves decisions and sealed exports while relocking commands, and refuses an incomplete baseline',async t=>{
  const {api,pg,command,proposal,backup,detail}=await practice(t);
  const p=await proposal();
  await api('propose',p);
  await api('decide',command({changeId:p.requestId,version:1,decision:'defer',reason:'Inspect the seal.'}));
  const before=await backup(), sql=await stagedMatterSql({upgrade:true});
  await pg.exec(sql);
  await assert.rejects(detail(),fail('42501'));
  const after=await backup();
  validateRecoverySnapshot(after);
  assert.deepEqual(after.reviewHistory,before.reviewHistory);
  await pg.exec('ALTER FUNCTION calibugan_portal.review_recovery_rows(text,uuid) RENAME TO incomplete_baseline');
  await assert.rejects(pg.exec(sql),fail('55000'));
  await pg.exec('ROLLBACK; ALTER FUNCTION calibugan_portal.incomplete_baseline(text,uuid) RENAME TO review_recovery_rows');
  assert.deepEqual((await backup()).reviewHistory,before.reviewHistory);
});
