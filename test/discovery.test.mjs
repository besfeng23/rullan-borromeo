import assert from "node:assert/strict";
import test from "node:test";
import {createDiscoveryHandler} from "../api/discovery.mjs";

const env={
  CALIBUGAN_PORTAL_HOST:"calibugan.example.test",
  CALIBUGAN_AUTH_URL:"https://upvrrdllwmcrpugwwibi.supabase.co",
  CALIBUGAN_AUTH_KEY:"synthetic-publishable-key",
  VERCEL_ENV:"production"
};
const token="A".repeat(43);
function invoke(handler,{method="POST",headers={},body}={}){
  const response={statusCode:null,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},
    end(b){this.json=JSON.parse(b);this.done=true;}};
  const request={method,headers:{host:"calibugan.example.test",origin:"https://calibugan.example.test",
    "content-type":"application/json",...headers},body:body??{op:"open",token,payload:{}}};
  return Promise.resolve(handler(request,response)).then(()=>response);
}
test("discovery GET reports service availability but not a form invite",async()=>{
  const handler=createDiscoveryHandler({env,provider:async()=>{throw Error("not called")}});
  const res=await invoke(handler,{method:"GET"});
  assert.equal(res.statusCode,200);assert.equal(res.json.status,"available");
  assert.equal(res.headers["cache-control"],"no-store, private");
});
test("invitation token is required and no database call occurs on invalid request",async()=>{
  let calls=0;
  const handler=createDiscoveryHandler({env,provider:async()=>{calls++;return {ok:true,data:{}};}});
  for(const input of [{op:"open",token:"wrong",payload:{}},{op:"unknown",token,payload:{}},
    {op:"open",token,payload:[]}]){
    const r=await invoke(handler,{body:input});
    assert.equal(r.statusCode,400);
  }
  assert.equal(calls,0);
});
test("origin, host and cross-site requests are rejected",async()=>{
  const handler=createDiscoveryHandler({env,provider:async()=>({ok:true,data:{}})});
  assert.equal((await invoke(handler,{headers:{origin:"https://attacker.invalid"}})).statusCode,403);
  assert.equal((await invoke(handler,{headers:{host:"attacker.invalid"}})).statusCode,404);
  assert.equal((await invoke(handler,{headers:{"sec-fetch-site":"cross-site"}})).statusCode,403);
  assert.equal((await invoke(handler,{headers:{"content-type":"text/plain"}})).statusCode,415);
});
test("valid private answers use exactly the dedicated Supabase RPC, not a service-role token",async()=>{
  let call;
  const handler=createDiscoveryHandler({env,provider:async(url,options)=>{
    call={url,options};return {ok:true,data:{saved:true,submitted:false}};}});
  const res=await invoke(handler,{body:{op:"save",token,payload:{name:"Synthetic",answers:{"1":"Uses the Sheet"}}}});
  assert.equal(res.statusCode,200);assert.deepEqual(res.json.result,{saved:true,submitted:false});
  assert.equal(call.url,"https://upvrrdllwmcrpugwwibi.supabase.co/rest/v1/rpc/calibugan_discovery_public");
  assert.deepEqual(JSON.parse(call.options.body),{op:"save",token,payload:{name:"Synthetic",answers:{"1":"Uses the Sheet"}}});
  assert.equal(call.options.headers.apikey,env.CALIBUGAN_AUTH_KEY);
  assert.equal(call.options.headers.Authorization,undefined);
});
test("error responses mask provider details and preserve actionable conflict codes",async()=>{
  const handler=createDiscoveryHandler({env,provider:async()=>({ok:false,status:403,data:{code:"PDI02",message:"SENSITIVE PROVIDER INFORMATION"}})});
  const res=await invoke(handler);assert.equal(res.statusCode,409);
  assert.equal(res.json.error,"This questionnaire has already been submitted.");
  assert.ok(!JSON.stringify(res.json).includes("SENSITIVE"));
});
test("oversized body is rejected before calling storage",async()=>{
  let calls=0;
  const handler=createDiscoveryHandler({env,provider:async()=>{calls++;return {ok:true,data:{}}}});
  const r=await invoke(handler,{body:{op:"file.part",token,payload:{base64:"A".repeat(900000)}}});
  assert.equal(r.statusCode,413);assert.equal(calls,0);
});
