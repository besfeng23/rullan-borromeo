import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createPublicInquiry, normalizeInquiry, inquiryNetwork } from "../app/public-inquiry.mjs";
import legacyIntake, { createInquiryHandler } from "../api/public-inquiry.mjs";
import brandedIntake from "../api/rullan-borromeo-inquiry.mjs";
import { renderOffice, formFor, normalizeOffice } from "../preview/portal-office.js";

const key=randomBytes(32).toString("base64url"),ip="192.0.2.10";
const cfg={origin:"https://calibugan.vercel.app",authUrl:"https://example.supabase.co",authKey:"synthetic-public-key",inquiryKey:key};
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
 const calls=[];const handler=createInquiryHandler({env:{CALIBUGAN_PORTAL_HOST:"calibugan.vercel.app",CALIBUGAN_AUTH_URL:cfg.authUrl,CALIBUGAN_AUTH_KEY:cfg.authKey,CALIBUGAN_INQUIRY_KEY:key},service:()=>({prepare:async()=>({state:"ready"}),submit:async body=>{calls.push(body);return {received:true,reference:"QI-ABCDEF123456"};}})});
 const base={method:"POST",headers:{host:"calibugan.vercel.app",origin:"https://calibugan.vercel.app","content-type":"application/json","x-vercel-forwarded-for":ip,"sec-fetch-site":"same-origin"},body:payload};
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


test("both deployed entry points submit only to their fixed office and reject each other's challenges", async t => {
  const host = "consultation.example.test";
  const env = {
    VERCEL_ENV: "production",
    CALIBUGAN_PORTAL_HOST: host,
    CALIBUGAN_AUTH_URL: cfg.authUrl,
    CALIBUGAN_AUTH_KEY: cfg.authKey,
    CALIBUGAN_INQUIRY_KEY: key,
  };
  for (const [name, setting] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = setting;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  let clock = 1796796000000;
  t.mock.method(Date, "now", () => clock);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const rpc = new URL(url).pathname.split("/").pop();
    const args = JSON.parse(options.body);
    calls.push({ rpc, args });
    const result = rpc.endsWith("_ready") ? true : { received: true, reference: "QI-ABCDEF123456" };
    return Response.json(result);
  });
  const invoke = async (handler, body) => {
    const headers = { host, origin: "https://" + host, "content-type": "application/json", "x-vercel-forwarded-for": ip };
    const res = { setHeader() {}, end(value) { this.body = JSON.parse(value); } };
    await handler({ method: body ? "POST" : "GET", headers, body }, res);
    return res;
  };

  const first = await invoke(legacyIntake);
  const second = await invoke(brandedIntake);
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.deepEqual(calls.map(call => call.rpc), ["calibugan_public_inquiry_ready", "rullan_borromeo_public_inquiry_ready"]);
  clock += 3000;
  const form = { ...payload, requestId: randomUUID(), challenge: first.body.challenge };
  assert.equal((await invoke(brandedIntake, form)).statusCode, 400);
  assert.equal((await invoke(legacyIntake, { ...form, challenge: second.body.challenge })).statusCode, 400);
  assert.equal(calls.length, 2);

  const oldResult = await invoke(legacyIntake, form);
  const brandedResult = await invoke(brandedIntake, { ...form, requestId: randomUUID(), challenge: second.body.challenge, owner_id: "forged" });
  assert.deepEqual(oldResult.body, { received: true, reference: "QI-ABCDEF123456" });
  assert.deepEqual(brandedResult.body, oldResult.body);
  const [oldCall, brandedCall] = calls.slice(2);
  assert.equal(oldCall.rpc, "calibugan_public_inquiry_submit");
  assert.equal(brandedCall.rpc, "rullan_borromeo_public_inquiry_submit");
  assert.deepEqual(brandedCall.args.payload, oldCall.args.payload);
  assert.equal(brandedCall.args.payload.owner_id, undefined);
  assert.notEqual(brandedCall.args.network_hash, oldCall.args.network_hash);
  assert.notEqual(brandedCall.args.contact_hash, oldCall.args.contact_hash);
});
