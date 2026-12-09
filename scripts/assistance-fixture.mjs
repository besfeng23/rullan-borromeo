// Synthetic review only. Real PostgreSQL policies, gateway and scanner RPCs.
// Storage HTTP and the antivirus verdict are simulated, with no network access.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createPrivateDocumentStore } from '../app/private-document-store.mjs';
import { createReviewFixture } from './review-fixture.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export async function createAssistanceFixture() {
  const f = await createReviewFixture({scope:'review'});
  const { pg, as, owner, scope, caseId } = f;
  const gateway = randomUUID(), scanner = randomUUID();
  const machineSessions = new Map([gateway,scanner].map(id=>[id,randomUUID()]));
  try {
    for (const [kind,id] of Object.entries({gateway,scanner})) {
      await pg.query('INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())',[id]);
      if(f.sessionIds){
        const sid=machineSessions.get(id);
        f.sessionIds.set(id,sid);
        await pg.query("INSERT INTO auth.sessions(id,user_id,aal) VALUES($1,$2,'aal1')",[sid,id]);
      }
      await pg.query('INSERT INTO calibugan_portal.document_principals(user_id,kind) VALUES($1,$2)',[id,kind]);
    }
    // Copy before cutover. Inline reads and ordinary subsequent uploads stay available.
    await pg.exec('UPDATE calibugan_portal.document_storage_policy SET staging_enabled=true');
    const storage = (id,operation,sql,params) => pg.transaction(async tx => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true),set_config('storage.operation',$2,true)",
        [JSON.stringify({sub:id,session_id:machineSessions.get(id),role:'authenticated',aal:'aal1',is_anonymous:false}),operation]);
      await tx.exec('SET LOCAL ROLE authenticated');
      return (await tx.query(sql,params)).rows[0];
    });
    const read = (id,bucket,path,info=false) => storage(id,
      info ? 'object.get_authenticated_info' : 'object.get_authenticated',
      'SELECT id,bucket_id,name,octet_length(test_content) AS size,test_content FROM storage.objects WHERE bucket_id=$1 AND name=$2',
      [bucket,path]);
    const store = createPrivateDocumentStore({authUrl:'https://fixture.supabase.co',authKey:'fixture'},{
      auth:{getToken:async()=>gateway},
      async provider(url,{body}) {
        const a=JSON.parse(body);
        if (url.endsWith('/calibugan_portal_object_migrate_part')) return {ok:true,data:await as(gateway,
          'SELECT public.calibugan_portal_object_migrate_part($1,$2)',[a.lease_token,a.idx],'aal1')};
        assert.ok(url.endsWith('/calibugan_portal_object_finalize_commit'));
        return {ok:true,data:await as(gateway,'SELECT public.calibugan_portal_object_finalize_commit($1,$2,$3,$4)',
          [a.lease_token,a.observed_bytes,a.observed_sha256,a.command_id],'aal1')};
      },
      async fetchImpl(url,{method='GET',headers,body}) {
        const [,prefix,bucket,path] = new URL(url).pathname.match(/^\/storage\/v1\/object\/((?:info\/)?authenticated\/)?([^/]+)\/(.+)$/);
        if (method==='POST' && !prefix) {
          await storage(gateway,'object.upload',
            'INSERT INTO storage.objects(bucket_id,name,metadata,test_content) VALUES($1,$2,$3,$4)',
            [bucket,path,{size:body.length},body]);
          return new Response(null,{status:201});
        }
        assert.equal(method,'GET');
        assert.ok(prefix);
        const info=prefix.startsWith('info/');
        const row=await read(gateway,bucket,path,info);
        if (!row) return new Response(null,{status:404});
        const {test_content:bytes,...meta}=row;
        if (info) return Response.json(meta);
        if (!headers.Range) return new Response(bytes);
        const [,start,end]=headers.Range.match(/^bytes=(\d+)-(\d+)$/);
        return new Response(bytes.slice(Number(start),Number(end)+1),{status:206,
          headers:{'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length}});
      },
    });
    const detail=()=>as(owner,"SELECT public.calibugan_portal_review($1,'detail',$2)",[scope,{caseId}]);
    async function scan(id,bytes) {
      const digest=hash(bytes);
      const before=await detail();
      assert.equal(before.fileHashes[id],digest,'expected the exact original in this matter');
      if (before.cleanFiles.includes(id)) return before;
      await store.migrate({scope,id,rpc:(name,args)=>{
        assert.equal(name,'object_migrate_prepare');
        return as(owner,'SELECT public.calibugan_portal_object_migrate_prepare($1,$2)',[args.s,args.target]);
      }});
      const job=await as(scanner,'SELECT public.calibugan_portal_scan_claim()',[],'aal1');
      assert.equal(job?.fileId,id);
      const row=await read(scanner,job.bucket,job.path);
      assert.equal(row.id,job.objectId);
      assert.equal(hash(row.test_content),digest);
      const partHashes=[];
      for (let pos=0;pos<row.size;pos+=1048576) {
        const part=row.test_content.subarray(pos,pos+1048576);
        partHashes.push({index:partHashes.length,bytes:part.length,sha256:hash(part)});
      }
      const now=new Date().toISOString();
      await as(scanner,'SELECT public.calibugan_portal_scan_complete($1,$2,$3,$4)',
        [job.jobId,job.leaseToken,randomUUID(),{outcome:'clean',sha256:digest,bytes:row.size,
          objectId:row.id,policyVersion:job.policyVersion,engine:'ClamAV 0-fixture',definitionsVersion:'1',
          definitionsUpdatedAt:now,scannedAt:now,partHashes}],'aal1');
      const after=await detail();
      assert.ok(after.cleanFiles.includes(id));
      assert.equal(after.fileHashes[id],digest);
      const file=await as(owner,'SELECT public.calibugan_portal_file($1,$2)',[scope,id]);
      assert.equal(file.base64 ? hash(Buffer.from(file.base64,'base64')) : file.sha256,digest);
      return after;
    }
    await scan(f.fileId,f.bytes);
    const documentStore=Object.freeze({enabled:store.enabled,downloadPart:store.downloadPart});
    return {...f,scan,documentStore,machineSessions};
  } catch(error) {
    await pg.close();
    throw error;
  }
}
