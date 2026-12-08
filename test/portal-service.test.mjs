import test from "node:test";
import assert from "node:assert/strict";
import { createPortalService } from "../app/portal-service.mjs";
import { Problem } from "../app/common.mjs";
const req = new Request("https://calibugan.vercel.app/api/client-portal");
const cfg={origin:"https://calibugan.vercel.app",authUrl:"https://example.supabase.co",authKey:"test"};
const user={actor:"aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",access:"test-access",stepup:true,factors:[]};
const id="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
function fixture({identity=user,enrolled=true,role="review_operator"}={}){
 const calls=[];
 const auth={identify:async()=>{if(identity instanceof Error)throw identity;return identity;},action:async(_req,op)=>({cookie:"test=1; Secure",op})};
 const provider=async(url,opts)=>{const op=url.split("calibugan_portal_").at(-1);const args=JSON.parse(opts.body||"{}");calls.push({op,args});return {ok:true,status:200,data:op==="enrolled"?enrolled:op==="access"?[{scope:"review",role,name:"Test"}]:op==="client"?[{kind:"update",body:"Approved"}]:op==="publish"?id:op==="revoke"?true:op==="document"?{name:"record.txt",text:"Approved"}:{recipients:[],releases:[]}};};
 return {api:createPortalService(cfg,{auth,provider}).api,calls};
}
test("anonymous clients cannot access persistent records",async()=>{
 const {api,calls}=fixture({identity:new Problem(401,"Sign in")});
 assert.deepEqual(await api(req,{op:"state"}),{state:"signed_out"});
 await assert.rejects(api(req,{op:"client",scope:"review"}),e=>e.status===401);
 assert.equal(calls.length,0);
});
test("no unrelated account can enroll or retrieve records",async()=>{
 const {api,calls}=fixture({enrolled:false});
 await assert.rejects(api(req,{op:"auth.enroll"}),e=>e.status===403);
 await assert.rejects(api(req,{op:"client",scope:"review"}),e=>e.status===403);
 assert.ok(calls.every(x=>x.op==="enrolled"));
});
test("MFA and scope are enforced before reading records",async()=>{
 const {api,calls}=fixture({identity:{...user,stepup:false}});
 assert.equal((await api(req,{op:"state"})).state,"mfa");
 await assert.rejects(api(req,{op:"client",scope:"review"}),e=>e.status===403);
 assert.ok(!calls.some(x=>x.op==="client"));
 const allowed=fixture();
 await assert.rejects(allowed.api(req,{op:"client",scope:"live"}),e=>e.status===403);
 assert.deepEqual((await allowed.api(req,{op:"client",scope:"review"})).result,[{kind:"update",body:"Approved"}]);
});
test("client cannot publish and explicit approval is required",async()=>{
 const c=fixture({role:"client"});
 await assert.rejects(c.api(req,{op:"publish",scope:"review",confirmed:true}),e=>e.status===403);
 const a=fixture();
 const data={op:"publish",scope:"review",recipient:id,kind:"fee",matter:"Test",title:"Approved fee",body:"Approved",amount:"12.30"};
 await assert.rejects(a.api(req,{...data,confirmed:false}),e=>e.status===400);
 assert.equal((await a.api(req,{...data,confirmed:true})).ok,true);
 assert.equal(a.calls.find(x=>x.op==="publish").args.amount,1230);
 assert.ok(!a.calls.find(x=>x.op==="publish").args.author_id);
 await assert.rejects(a.api(req,{op:"revoke",scope:"review",id,confirmed:false}),e=>e.status===400);
});
