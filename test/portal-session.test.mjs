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
