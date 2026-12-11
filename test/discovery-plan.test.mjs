import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createPortalService } from "../app/portal-service.mjs";
import { Problem } from "../app/common.mjs";

const req=new Request("https://calibugan.vercel.app/api/client-portal");
const cfg={origin:"https://calibugan.vercel.app",authUrl:"https://calibugan.supabase.co",authKey:"synthetic"};
const user={actor:"aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",access:"synthetic-token",email:"attorney@example.test",
 aal:"aal2",factors:[{id:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",factor_type:"totp",status:"verified"}]};
const target="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
function fixture({role="attorney",scope="live",identity=user,fail=false}={}){
 const calls=[];
 const auth={identify:async()=>{if(identity instanceof Error)throw identity;return identity;},action:async()=>({cookie:"s=1"})};
 const provider=async(url,opts)=>{
   const op=url.split("/").at(-1),body=JSON.parse(opts.body||"{}");
   calls.push({op,body,token:opts.headers?.Authorization});
   if(op==="calibugan_portal_enrolled")return {ok:true,status:200,data:true};
   if(op==="calibugan_portal_access")return {ok:true,status:200,data:[{scope,role}]};
   if(op==="calibugan_discovery_plan_admin")return fail?{ok:false,status:503,data:{message:"sensitive provider metadata"}}:
     {ok:true,status:200,data:body.op==="list"?{baseline:[{section:1,title:"Core problem"}],
       evidence:[],workingPlan:[],processing:[]}:{updated:true,decision:body.payload.decision}};
   throw Error("Unexpected RPC "+op);
 };
 return {calls,api:createPortalService(cfg,{auth,provider}).api};
}
test("approved live MFA attorney can inspect proposed plan evidence and submit reviewed decisions",async()=>{
 const {api,calls}=fixture();
 const r=await api(req,{op:"discovery.plan",scope:"live",action:"list",payload:{}});
 assert.equal(r.result.baseline[0].title,"Core problem");
 const x=await api(req,{op:"discovery.plan",scope:"live",action:"review",
   payload:{id:target,decision:"accepted",note:"Reviewed original evidence"}});
 assert.equal(x.result.updated,true);
 assert.equal(calls.filter(c=>c.op==="calibugan_discovery_plan_admin").length,2);
 assert.deepEqual(calls.at(-1).body,{op:"review",payload:{id:target,decision:"accepted",note:"Reviewed original evidence"}});
 assert.equal(calls.at(-1).token,"Bearer synthetic-token");
});
test("client, review operator, AAL1 and wrong scope cannot access plan review",async()=>{
 for(const options of [
  {role:"client",scope:"live"},
  {role:"review_operator",scope:"review"},
  {role:"attorney",scope:"review"},
  {identity:{...user,aal:"aal1"}}
 ]){
   const {api,calls}=fixture(options);
   await assert.rejects(api(req,{op:"discovery.plan",scope:"live",action:"list",payload:{}}),
     e=>e instanceof Problem&&e.status===403);
   assert.ok(!calls.some(c=>c.op==="calibugan_discovery_plan_admin"));
 }
});
test("plan API blocks unapproved actions, cross-practice scope, and masks provider diagnostics",async()=>{
 const {api,calls}=fixture();
 await assert.rejects(api(req,{op:"discovery.plan",scope:"live",action:"delete",payload:{}}),e=>e.status===400);
 await assert.rejects(api(req,{op:"discovery.plan",scope:"live",action:"review",payload:[]}),e=>e.status===400);
 assert.ok(!calls.some(c=>c.op==="calibugan_discovery_plan_admin"));
 const bad=fixture({fail:true});
 await assert.rejects(bad.api(req,{op:"discovery.plan",scope:"live",action:"list",payload:{}}),
   e=>e.status===503&&!String(e.message).includes("sensitive"));
});
test("database auto-maps only submitted answers and preserves approved plan, source metadata and tenant isolation",async()=>{
 const s=await readFile(new URL("../supabase/calibugan_discovery_plan_sync.sql",import.meta.url),"utf8");
 assert.match(s,/CREATE TRIGGER discovery_plan_auto_map/);
 assert.match(s,/NEW\.submitted_at IS NOT NULL/);
 assert.match(s,/CREATE TABLE calibugan_portal\.discovery_plan_impacts/);
 assert.match(s,/CREATE TABLE calibugan_portal\.discovery_plan_updates/);
 assert.match(s,/CREATE TABLE calibugan_portal\.discovery_plan_ai_jobs/);
 assert.match(s,/state text NOT NULL DEFAULT 'awaiting_processor'/);
 assert.match(s,/calibugan_portal\.can_author\('live'\)/);
 assert.match(s,/p\.owner_id=current_owner/);
 assert.match(s,/evidence\.reviewed/);
 assert.match(s,/ON DELETE RESTRICT/);
 assert.match(s,/REVOKE ALL ON calibugan_portal\.discovery_plan_impacts/);
 assert.doesNotMatch(s,/UPDATE calibugan_portal\.discovery_plan_sections/);
});
