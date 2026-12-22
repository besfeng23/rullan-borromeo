import test from "node:test";
import assert from "node:assert/strict";
import {authService,hasMfa,readSession} from "../app/portal-session.mjs";
import {seal,unseal} from "../app/common.mjs";
const cfg={origin:"https://rullan-borromeo.vercel.app",authUrl:"https://example.supabase.co",authKey:"test",encryption:Buffer.alloc(32,7)};
const uid="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const claims={iss:cfg.authUrl+"/auth/v1",sub:uid,aud:"authenticated",role:"authenticated",aal:"aal1",is_anonymous:false,exp:Math.floor(Date.now()/1000)+300};
const bearer=c=>"test."+Buffer.from(JSON.stringify(c)).toString("base64url")+".test";
const req=c=>new Request(cfg.origin,{headers:{cookie:"__Host-calibugan-portal="+seal(cfg.encryption,{access:bearer(c),exp:Date.now()+300000},cfg.origin)}});
const provider=async()=>({ok:true,data:{id:uid,email:"approved@example.test",email_confirmed_at:"2026-01-01",is_anonymous:false,factors:[{status:"verified",factor_type:"totp",id:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"}]}});
test("provider-backed password identity is usable only for MFA bootstrap until AAL2",async()=>{
 const a=authService(cfg,provider);
 const first=await a.identify(req(claims)),second=await a.identify(req({...claims,aal:"aal2"}));
 assert.equal(first.actor,uid);
 assert.equal(first.aal,"aal1");
 assert.equal(hasMfa(first),false);
 assert.equal(hasMfa(second),true);
 assert.equal(hasMfa({...second,factors:[]}),false);
 await assert.rejects(a.identify(req({...claims,is_anonymous:true})),e=>e.status===401);
 await assert.rejects(a.identify(req({...claims,role:"anon"})),e=>e.status===401);
 await assert.rejects(a.identify(req({...claims,exp:1})),e=>e.status===401);
 await assert.rejects(a.action(req(claims),"auth.mfa",{}),e=>e.status===404);
});
test("unverified provider identities cannot access the portal",async()=>{
 const a=authService(cfg,async()=>({ok:true,data:{id:uid,email:"approved@example.test",email_confirmed_at:null}}));
 await assert.rejects(a.identify(req(claims)),e=>e.status===401);
});
test("verified profile metadata is display-only and identity claims remain authoritative",async()=>{
 const base=(await provider()).data;
 const a=authService(cfg,async()=>({ok:true,data:{...base,user_metadata:{display_name:" Fictional Display ",role:"attorney",email:"untrusted@example.test"}}}));
 const user=await a.verifyAccess(bearer(claims));
 assert.equal(user.displayName,"Fictional Display");
 assert.equal(user.email,"approved@example.test");
 assert.equal(user.actor,uid);
 assert.equal("role" in user,false);
 assert.equal("name" in user,false);
 await assert.rejects(a.verifyAccess(bearer({...claims,iss:"https://wrong.example/auth/v1"})),e=>e.status===401);
 await assert.rejects(a.verifyAccess(bearer({...claims,sub:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"})),e=>e.status===401);
 const fallback=authService(cfg,async()=>({ok:true,data:{...base,user_metadata:{display_name:"Bad\u0000Name",full_name:"Fictional Full Name"}}}));
 assert.equal((await fallback.identify(req(claims))).displayName,"Fictional Full Name");
 const empty=authService(cfg,async()=>({ok:true,data:{...base,user_metadata:{display_name:"x".repeat(121)}}}));
 assert.equal((await empty.identify(req(claims))).displayName,"");
});
test("AAL1 cookies expire within 15 minutes and verified AAL2 within 1 hour, respecting both provider limits",async()=>{
 const sessionId="cccccccc-cccc-4ccc-cccc-cccccccccccc",factorId="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
 for(const [aal,expiresIn,jwtSeconds,ceiling] of [
  ["aal1",7200,7200,900],["aal1",120,7200,120],["aal1",3600,60,60],
  ["aal2",7200,7200,3600],["aal2",120,7200,120],["aal2",3600,60,60],
 ]){
  const expiry=Math.floor(Date.now()/1000)+jwtSeconds;
  const access=bearer({...claims,aal,session_id:sessionId,exp:expiry});
  const a=authService(cfg,async url=>{
   if(url.endsWith("/user"))return provider();
   if(url.endsWith("/challenge"))return {ok:true,data:{id:"dddddddd-dddd-4ddd-dddd-dddddddddddd"}};
   return {ok:true,data:{access_token:access,expires_in:expiresIn}};
  });
  const before=Date.now();
  const result=aal==="aal1"?await a.action(req(claims),"auth.password",{email:"approved@example.test",password:"synthetic-only"}):
   await a.action(req({...claims,session_id:sessionId}),"auth.mfa.verify",{factorId,code:"123456"});
  const maxAge=Number(result.cookie.match(/Max-Age=(\d+)/)[1]);
  const saved=unseal(cfg.encryption,readSession(result.cookie),cfg.origin);
  assert.ok(maxAge<=ceiling&&maxAge>=ceiling-2,`${aal}: cookie respects shortest lifetime`);
  assert.ok(saved.exp<=expiry*1000,"Encrypted session never outlives the provider JWT");
  assert.ok(saved.exp>=before+maxAge*1000&&saved.exp<=Date.now()+maxAge*1000,"Cookie and encrypted expiry use the same bounded lifetime");
  assert.equal(saved.access,access);
 }
});
