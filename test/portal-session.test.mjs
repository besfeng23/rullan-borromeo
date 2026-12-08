import test from "node:test";
import assert from "node:assert/strict";
import {authService} from "../app/portal-session.mjs";
import {seal} from "../app/common.mjs";
const cfg={origin:"https://calibugan.vercel.app",authUrl:"https://example.supabase.co",authKey:"test",encryption:Buffer.alloc(32,7)};
const uid="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const claims={iss:cfg.authUrl+"/auth/v1",sub:uid,aud:"authenticated",role:"authenticated",aal:"aal1",is_anonymous:false,exp:Math.floor(Date.now()/1000)+300};
const bearer=c=>"test."+Buffer.from(JSON.stringify(c)).toString("base64url")+".test";
const req=c=>new Request(cfg.origin,{headers:{cookie:"__Host-calibugan-portal="+seal(cfg.encryption,{access:bearer(c),exp:Date.now()+300000},cfg.origin)}});
const provider=async()=>({ok:true,data:{id:uid,email:"approved@example.test",email_confirmed_at:"2026-01-01",is_anonymous:false,factors:[{status:"verified",factor_type:"totp",id:"existing-factor"}]}});
test("verified password JWT is accepted even when an authenticator is enrolled",async()=>{
 const a=authService(cfg,provider);
 assert.equal((await a.identify(req(claims))).actor,uid);
 assert.equal((await a.identify(req({...claims,aal:"aal2"}))).actor,uid);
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
