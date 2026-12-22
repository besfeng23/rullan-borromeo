import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createPublicInquiry, normalizeInquiry, inquiryNetwork } from "../app/public-inquiry.mjs";
import { createInquiryHandler } from "../api/public-inquiry.mjs";
import { renderOffice, formFor, normalizeOffice } from "../preview/portal-office.js";

const key=randomBytes(32).toString("base64url"),ip="192.0.2.10";
const cfg={origin:"https://rullan-borromeo.vercel.app",authUrl:"https://example.supabase.co",authKey:"synthetic-public-key",inquiryKey:key};
const payload={name:"Fictional consultation requester",email:" Person@Example.TEST ",phone:"+63 900 000 0000",category:"Property",parties:"Fictional parties",summary:"A synthetic property inquiry for verification.",consent:true,website:""};
function fixture({ready=true,result={received:true,reference:"QI-ABCDEF123456"},error}={}){
 let clock=1796796000000;const calls=[];
 const api=createPublicInquiry(cfg,{now:()=>clock,provider:async(url,options)=>{
   calls.push({url,args:JSON.parse(options.body)});
   if(url.endsWith("_ready"))return {ok:true,status:200,data:ready};
   return error?{ok:false,status:400,data:{code:error}}:{ok:true,status:200,data:result};
 }});
 return {api,calls,tick:n=>{clock+=n;}};
}
test("minimal consultation fields are normalized and caller authority is excluded",()=>{
 const result=normalizeInquiry({...payload,scope:"live",owner_id:"forged",role:"attorney",ip:"forged"});
 assert.equal(result.email,"person@example.test");
 assert.deepEqual(Object.keys(result).sort(),["category","consent","email","name","parties","phone","summary"]);
 for(const bad of [{consent:false},{email:"invalid"},{summary:"x"},{summary:"x".repeat(601)},{website:"https://spam.test"},{category:"forged"},{phone:"Call me<script>"},{name:"  "},{name:"control\u0001character"}])assert.throws(()=>normalizeInquiry({...payload,...bad}),e=>e.status===400);
});
test("public submission requires configured secret, provider readiness, timed IP-bound challenge",async()=>{
 assert.throws(()=>createPublicInquiry({...cfg,inquiryKey:""}),e=>e.status===503);
 await assert.rejects(fixture({ready:false}).api.prepare(ip),e=>e.status===503);
 const {api,calls,tick}=fixture(),start=await api.prepare(ip),requestId=randomUUID();
 assert.doesNotMatch(JSON.stringify(start),new RegExp(key));
 await assert.rejects(api.submit({...payload,requestId,challenge:start.challenge},ip),e=>e.status===400);
 tick(3000);
 await assert.rejects(api.submit({...payload,requestId,challenge:start.challenge},"192.0.2.11"),e=>e.status===400);
 await assert.rejects(api.submit({...payload,requestId,challenge:start.challenge.slice(0,-1)+"x"},ip),e=>e.status===400);
 const result=await api.submit({...payload,requestId,challenge:start.challenge,scope:"forged",owner_id:"forged"},ip);
 assert.deepEqual(result,{received:true,reference:"QI-ABCDEF123456"});
 const sent=calls.at(-1).args;
 assert.equal(sent.server_key,key);assert.equal(sent.request_id,requestId);
 assert.match(sent.network_hash,/^[a-f0-9]{64}$/);assert.match(sent.contact_hash,/^[a-f0-9]{64}$/);
 assert.doesNotMatch(JSON.stringify(sent),/192\.0\.2\.10|forged/);
 tick(3600000);await assert.rejects(api.submit({...payload,requestId,challenge:start.challenge},ip),e=>e.status===400);
});
test("public response minimizes metadata and maps duplicate, rate and provider uncertainty",async()=>{
 for(const [code,status]of[["PIR01",429],["23505",409],["42501",503],["XX000",503]]){
  const f=fixture({error:code});const {challenge}=await f.api.prepare(ip);f.tick(3000);
  await assert.rejects(f.api.submit({...payload,challenge,requestId:randomUUID()},ip),e=>e.status===status&&!e.message.includes(key));
 }
 const f=fixture({result:{received:true,reference:"QI-ABCDEF123456",owner_id:"private",payload,secret:key}}),{challenge}=await f.api.prepare(ip);f.tick(3000);
 assert.deepEqual(Object.keys(await f.api.submit({...payload,challenge,requestId:randomUUID()},ip)).sort(),["received","reference"]);
});
test("only trusted edge IP, allowed host, same origin and bounded JSON reach intake service",async()=>{
 assert.equal(inquiryNetwork({headers:{"x-vercel-forwarded-for":ip,"x-forwarded-for":"spoof"}}),ip);
 assert.throws(()=>inquiryNetwork({headers:{"x-forwarded-for":"192.0.2.1, 192.0.2.2"}}),e=>e.status===503);
 assert.throws(()=>inquiryNetwork({headers:{},body:{ip}}),e=>e.status===503);
 const calls=[];const handler=createInquiryHandler({env:{RULLAN_BORROMEO_PORTAL_HOST:"rullan-borromeo.vercel.app",NOMOTHEA_AUTH_URL:cfg.authUrl,NOMOTHEA_AUTH_KEY:cfg.authKey,CALIBUGAN_INQUIRY_KEY:key},service:()=>({prepare:async()=>({state:"ready"}),submit:async body=>{calls.push(body);return {received:true,reference:"QI-ABCDEF123456"};}})});
 const base={method:"POST",headers:{host:"rullan-borromeo.vercel.app",origin:"https://rullan-borromeo.vercel.app","content-type":"application/json","x-vercel-forwarded-for":ip,"sec-fetch-site":"same-origin"},body:payload};
 const run=async req=>{let body;const res={setHeader(){},end(value){body=JSON.parse(value);}};await handler(req,res);return {status:res.statusCode,body};};
 assert.equal((await run(base)).status,200);
 for(const [change,expected]of[[{headers:{...base.headers,origin:"https://evil.test"}},403],[{headers:{...base.headers,host:"evil.test"}},404],[{headers:{...base.headers,"sec-fetch-site":"cross-site"}},403],[{method:"PUT"},405],[{body:"x".repeat(9000)},413],[{body:"invalid"},400]])assert.equal((await run({...base,...change})).status,expected);
 assert.equal(calls.length,1);
});
test("intake renders escaped website submissions and requires explicit import or close",()=>{
 const q={id:randomUUID(),reference:"QI-ABCDEF123456",created_at:"2026-12-09T00:00:00Z",payload:{...normalizeInquiry(payload),name:"<img src=x onerror=alert(1)>"}};
 const data=normalizeOffice({cases:[],work:[],entries:[],recipients:[],inquiries:{enabled:true,items:[q],count:1}});
 const rendered=renderOffice(data,"intake",null,"");
 assert.match(rendered,/Website consultations/);assert.match(rendered,/data-office="inquiry.import"/);assert.match(rendered,/&lt;img/);assert.doesNotMatch(rendered,/<img src=x/);
 const review=formFor(data,"inquiry.import",q.id);assert.equal(review.action,"inquiry.import");assert.match(review.body,/pending|conflict review/);assert.match(review.body,/unverified/);
 assert.match(formFor(data,"inquiry.dismiss",q.id).body,/Reason for closing/);
 assert.throws(()=>formFor(data,"inquiry.import",randomUUID()));
});
