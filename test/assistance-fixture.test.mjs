import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAssistanceFixture } from '../scripts/assistance-fixture.mjs';
import { sampleOrder } from '../scripts/review-fixture.mjs';

test('review rehearsal binds a second synthetic scan to its own original and rechecks access during object download',async t=>{
  const f=await createAssistanceFixture();
  t.after(()=>f.pg.close());
  const {as,scope,owner,other,caseId,pg,documentStore}=f;
  const id=randomUUID(),bytes=sampleOrder('The prior order is withdrawn. Counsel shall submit a new inventory.');
  await as(owner,"SELECT public.calibugan_portal_resource_action($1,'file.add',$2)",
    [scope,{caseId,id,name:'Amended-order.pdf',mime:'application/pdf',base64:bytes.toString('base64')}]);
  await assert.rejects(f.scan(id,f.bytes),/exact original/);
  const detail=await f.scan(id,bytes);
  assert.deepEqual(detail.cleanFiles.sort(),[id,f.fileId].sort());
  assert.equal(await as(other,'SELECT public.calibugan_portal_file($1,$2)',[scope,id]),null);
  const original=await as(owner,'SELECT public.calibugan_portal_file($1,$2)',[scope,id]);
  assert.deepEqual(Buffer.from(original.base64,'base64'),bytes);

  // Exercise the read-only adapter after cutover in this isolated database only.
  await pg.query('UPDATE calibugan_portal.document_storage_policy SET activation_evidence_sha256=$1,gate_activated_at=clock_timestamp(),uploads_enabled=true',
    [detail.frame]);
  const rpc=()=>as(owner,'SELECT public.calibugan_portal_file_part($1,$2,$3)',[scope,id,0]);
  const request={name:'file_part',args:{s:scope,target:id,part_index:0},descriptor:await rpc()};
  const downloaded=await documentStore.downloadPart({...request,rpc});
  assert.deepEqual(Buffer.from(downloaded.base64,'base64'),bytes);
  await assert.rejects(documentStore.downloadPart({...request,rpc:async()=>{
    await pg.query('DELETE FROM auth.mfa_factors WHERE user_id=$1',[owner]);
    return rpc();
  }}),{code:'42501'});
});
