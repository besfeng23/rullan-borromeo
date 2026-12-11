import test from "node:test";
import assert from "node:assert/strict";
import { createPortalService } from "../app/portal-service.mjs";
import { Problem } from "../app/common.mjs";
import { DOCUMENT_OPERATIONS } from "../app/portal-documents.mjs";
const req = new Request("https://calibugan.vercel.app/api/client-portal");
const cfg={origin:"https://calibugan.vercel.app",authUrl:"https://example.supabase.co",authKey:"test"};
const user={actor:"aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",email:"signed-in@example.test",access:"test-access",aal:"aal2",factors:[{id:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",factor_type:"totp",status:"verified",friendly_name:"Personal authenticator"}]};
const id="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
function fixture({identity=user,enrolled=true,role="review_operator",name="Test",scope="review",clientAccess}={}){
 const calls=[];
 const auth={identify:async()=>{if(identity instanceof Error)throw identity;return identity;},action:async(_req,op)=>({cookie:"test=1; Secure",op})};
 const provider=async(url,opts)=>{const op=url.split("calibugan_portal_").at(-1);const args=JSON.parse(opts.body||"{}");calls.push({op,args});return {ok:true,status:200,data:op==="enrolled"?enrolled:op==="access"?[{scope,role,name,...(clientAccess===undefined?{}:{client_access:clientAccess})}]:op==="client"?[{kind:"update",body:"Approved"}]:["publish","publish_case","publish_file"].includes(op)?id:op==="revoke"?true:op==="document"?{name:"record.txt",mime:"text/plain",text:"Approved"}:op==="file"?{name:"record.pdf",mime:"application/pdf",base64:"JVBERi0xLjQKJUVPRgo="}:{recipients:[],releases:[]}};};
 return {api:createPortalService(cfg,{auth,provider}).api,calls};
}
test("anonymous clients cannot access persistent records",async()=>{
 const {api,calls}=fixture({identity:new Problem(401,"Sign in")});
 assert.deepEqual(await api(req,{op:"state"}),{state:"signed_out"});
 await assert.rejects(api(req,{op:"client",scope:"review"}),e=>e.status===401);
 assert.equal(calls.length,0);
});
test("no unrelated account can sign in to the practice or retrieve records",async()=>{
 const {api,calls}=fixture({enrolled:false});
 await assert.rejects(api(req,{op:"state"}),e=>e.status===403);
 await assert.rejects(api(req,{op:"client",scope:"review"}),e=>e.status===403);
 assert.ok(calls.every(x=>x.op==="enrolled"));
});
test("ready state identifies only the verified current account and ignores supplied identity",async()=>{
 const {api,calls}=fixture({identity:{...user,name:"Unapproved provider label",refresh_token:"synthetic-refresh-secret"},name:"  Approved account label  "});
 const result=await api(req,{op:"state",email:"another@example.test",actor:"forged",account:{email:"another@example.test",name:"Another person"}});
 assert.deepEqual(result.account,{email:"signed-in@example.test",name:"Approved account label"});
 assert.deepEqual(result.memberships,[{scope:"review",role:"review_operator",name:"  Approved account label  "}]);
 assert.deepEqual(Object.keys(result).sort(),["account","memberships","state"]);
 assert.deepEqual(calls.map(x=>x.op),["enrolled","access"]);
 assert.doesNotMatch(JSON.stringify(result),/another@example|Unapproved provider label|synthetic-refresh-secret|test-access|aaaaaaaa-aaaa/);
 const second=fixture({identity:{...user,actor:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",email:"second@example.test"},name:"Second account"});
 assert.deepEqual((await second.api(req,{op:"state"})).account,{email:"second@example.test",name:"Second account"});
});
test("current account uses verified email when its own display label is blank",async()=>{
 const {api}=fixture({name:"   "});
 assert.deepEqual((await api(req,{op:"state"})).account,{email:"signed-in@example.test",name:"signed-in@example.test"});
});
test("AAL1 and stale AAL2 sessions reveal only MFA bootstrap and cannot call any private operation",async()=>{
 for(const identity of [{...user,aal:"aal1"},{...user,aal:"aal1",factors:[]},{...user,factors:[]},{...user,factors:[{...user.factors[0],factor_type:"phone"}]}]){
  const {api,calls}=fixture({identity});
  const state=await api(req,{op:"state",aal:"aal2",stepup:true,factors:user.factors});
  assert.equal(state.state,"mfa_required");
  assert.deepEqual(state.account,{email:user.email});
  assert.deepEqual(Object.keys(state).sort(),["account","mfa","state"]);
  assert.equal(state.mfa.stage,identity.factors.some(f=>f.factor_type==="totp")?"challenge":"enroll");
  for(const scope of ["review","live"])for(const op of ["client","author","publish","revoke","document","office","office.action","office.detail","office.search","office.file","office.resource","office.export",...DOCUMENT_OPERATIONS])
   await assert.rejects(api(req,{op,scope,aal:"aal2",stepup:true}),e=>e.status===403&&e.publicCode==="MFA_REQUIRED",op);
  assert.ok(calls.every(x=>x.op==="enrolled"),"No private RPC, including access, may run before MFA");
  await assert.rejects(api(req,{op:"auth.enroll"}),e=>e.status===404);
  await assert.rejects(api(req,{op:"auth.mfa"}),e=>e.status===404);
 }
});
test("MFA-authenticated clients cannot access attorney records",async()=>{
 const {api}=fixture({role:"client"});
 assert.equal((await api(req,{op:"state"})).state,"ready");
 await api(req,{op:"client",scope:"review"});
 await assert.rejects(api(req,{op:"office",scope:"review"}),e=>e.status===403);
});
test("live attorney reads its own client projection only with an explicit server capability",async()=>{
 const {api,calls}=fixture({scope:"live",role:"attorney",clientAccess:true});
 const state=await api(req,{op:"state"});
 assert.equal(state.memberships[0].client_access,true);
 await api(req,{op:"office",scope:"live"});
 assert.deepEqual((await api(req,{op:"client",scope:"live",recipient:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"})).result,[{kind:"update",body:"Approved"}]);
 await api(req,{op:"document",scope:"live",id,recipient:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"});
 assert.deepEqual(calls.find(x=>x.op==="client").args,{s:"live"});
 assert.deepEqual(calls.find(x=>x.op==="document").args,{s:"live",release:id});
 await assert.rejects(api(req,{op:"client",scope:"review",client_access:true}),e=>e.status===403);
 await assert.rejects(api(req,{op:"document",scope:"review",id,client_access:true}),e=>e.status===403);
});
test("live attorney cannot grant itself client access through request fields or truthy flags",async()=>{
 for(const clientAccess of [undefined,false,"true",1]){
   const {api,calls}=fixture({scope:"live",role:"attorney",clientAccess});
   await assert.rejects(api(req,{op:"client",scope:"live",client_access:true,role:"client"}),e=>e.status===403);
   await assert.rejects(api(req,{op:"document",scope:"live",id,client_access:true,membership:{role:"client"}}),e=>e.status===403);
   assert.ok(calls.every(x=>["enrolled","access"].includes(x.op)),"No recipient RPC may run without the server capability");
   await api(req,{op:"office",scope:"live"});
   assert.deepEqual(calls.slice(-2).map(x=>x.op),["office","inquiries"]);
 }
 const client=fixture({scope:"live",role:"client",clientAccess:false});
 await client.api(req,{op:"client",scope:"live"});
 await assert.rejects(client.api(req,{op:"office",scope:"live",client_access:true,role:"attorney"}),e=>e.status===403);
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

test("office operations are authorized and use explicit allowlisted payloads",async()=>{
 const c=fixture({role:"client"});
 await assert.rejects(c.api(req,{op:"office",scope:"review"}),e=>e.status===403);
 const a=fixture();
 await a.api(req,{op:"office",scope:"review"});
 await a.api(req,{op:"office.action",scope:"review",action:"case.create",payload:{id,reference:"QA-1",title:"QA estate",category:"Estate",parties:"QA parties",summary:"QA facts",owner_id:"forged"}});
 assert.equal(a.calls.find(x=>x.op==="office_action").args.b.recipient,null);
 assert.equal(Object.hasOwn(a.calls.find(x=>x.op==="office_action").args.b,"owner_id"),false);
 await assert.rejects(a.api(req,{op:"office.action",scope:"review",action:"work.create",payload:{caseId:id,id,kind:"deadline",label:"QA deadline",due:"2026-02-30",source:"QA"}}),e=>e.status===400);
 await a.api(req,{op:"publish",scope:"review",caseId:id,requestId:id,workId:id,recipient:id,kind:"milestone",title:"Verified date",body:"Approved",confirmed:true});
 assert.equal(a.calls.find(x=>x.op==="publish_case").args.work_id,id);
 assert.equal(a.calls.find(x=>x.op==="publish_case").args.request_id,id);
});

test("matter resources require author permission and validate upload and Google URL",async()=>{
 const c=fixture({role:"client"}),a=fixture();
 await assert.rejects(c.api(req,{op:"office.file",scope:"review",id}),e=>e.status===403);
 const p={caseId:id,id,name:"record.pdf",mime:"application/pdf",base64:"JVBERi0xLjQKJUVPRgo="};
 await assert.rejects(a.api(req,{op:"office.resource",scope:"review",action:"file.add",payload:p}),e=>e.status===503);
 assert.equal(a.calls.some(x=>x.op==="resource_action"&&x.args.op==="file.add"),false);
 await assert.rejects(a.api(req,{op:"office.resource",scope:"review",action:"file.add",payload:{...p,base64:"QUJDRA=="}}),e=>e.status===400);
 await assert.rejects(a.api(req,{op:"office.resource",scope:"review",action:"google.add",payload:{caseId:id,id,title:"Unsafe",url:"https://docs.google.com.evil.test/document/d/abcdefghijk/edit"}}),e=>e.status===400);
 await a.api(req,{op:"office.resource",scope:"review",action:"google.add",payload:{caseId:id,id,title:"Draft",url:"https://docs.google.com/document/d/abcdefghijk/edit?usp=sharing"}});
 assert.equal(a.calls.filter(x=>x.op==="resource_action").at(-1).args.b.url,"https://docs.google.com/document/d/abcdefghijk/edit");
 await a.api(req,{op:"publish",scope:"review",kind:"document",fileId:id,caseId:id,recipient:id,requestId:id,title:"Approved",body:"Exact file",confirmed:true});
 assert.equal(a.calls.find(x=>x.op==="publish_file").args.file_id,id);
 await assert.rejects(a.api(req,{op:"publish",scope:"review",kind:"document",fileId:id,documentText:"Other",caseId:id,recipient:id,requestId:id,title:"Approved",body:"Exact file",confirmed:true}),e=>e.status===400);
 await a.api(req,{op:"office.detail",scope:"review",id});
 await a.api(req,{op:"office.search",scope:"review",term:"QA"});
});
