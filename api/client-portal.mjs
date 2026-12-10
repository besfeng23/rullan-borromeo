import { createPortalService } from "../app/portal-service.mjs";
import { providerJson, Problem } from "../app/common.mjs";
import { portalHosts } from "../app/portal-host.mjs";
import { hostedProof } from "../app/hosted-binding.mjs";
import { documentStorageConfiguration } from "../app/private-document-store.mjs";

function configuration(req,env=process.env){
  const host=String(req.headers.host||"").toLowerCase();
  if(!portalHosts(env).includes(host))throw new Problem(404,"Unknown portal host.");
  const authUrl=env.CALIBUGAN_AUTH_URL,authKey=env.CALIBUGAN_AUTH_KEY;
  const encryption=Buffer.from(env.CALIBUGAN_SESSION_KEY||"","base64");
  if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(authUrl||"")||!authKey||encryption.length!==32)
    throw new Problem(503,"Portal configuration is unavailable.");
  return {origin:"https://"+host,authUrl,authKey,encryption,matterReview:env.CALIBUGAN_MATTER_REVIEW==="true",emailReady:env.CALIBUGAN_EMAIL_READY==="true",documentGateway:documentStorageConfiguration(env)};
}
function reply(res,status,data,cookie){
  res.statusCode=status;
  res.setHeader("Content-Type","application/json; charset=utf-8");
  res.setHeader("Cache-Control","no-store, private");
  res.setHeader("X-Content-Type-Options","nosniff");
  if(cookie)res.setHeader("Set-Cookie",cookie);
  res.end(JSON.stringify(data));
}
export default async function handler(req,res){
  try{
    const cfg=configuration(req);
    if(req.method==="GET"){
      // Verify that the deployed identity/data endpoint is reachable and refuses anonymous access.
      const r=await providerJson(cfg.authUrl+"/rest/v1/rpc/calibugan_portal_enrolled",{
        method:"POST",headers:{apikey:cfg.authKey,"Content-Type":"application/json"},body:"{}"
      });
      if(![401,403].includes(r.status)||r.data?.code!=="42501")throw new Problem(503,"Portal authorization health check failed.");
      // An invalid API key can also return 401. Only a database permission denial qualifies.
      const proof=hostedProof(req.headers["x-calibugan-check"],cfg);
      if(proof)res.setHeader("X-Calibugan-Binding",proof);
      return reply(res,200,{status:"ready",anonymousAccess:"denied"});
    }
    if(req.method!=="POST")throw new Problem(405,"Method not allowed.");
    if(req.headers.origin!==cfg.origin)throw new Problem(403,"Request origin rejected.");
    if(!String(req.headers["content-type"]||"").startsWith("application/json"))throw new Problem(415,"JSON required.");
    let body=req.body;
    if(body==null){
      let text="",size=0;
      for await(const c of req){size+=Buffer.byteLength(c);if(size>3000000)throw new Problem(413,"Request too large.");text+=c;}
      body=text;
    }
    if(typeof body==="string"||Buffer.isBuffer(body)){
      if(Buffer.byteLength(body)>3000000)throw new Problem(413,"Request too large.");
      try{body=JSON.parse(body.toString());}catch{throw new Problem(400,"Invalid JSON.");}
    }
    if(Buffer.byteLength(JSON.stringify(body))>3000000)throw new Problem(413,"Request too large.");
    const headers=new Headers();
    if(req.headers.cookie)headers.set("cookie",req.headers.cookie);
    const lifetime=new AbortController();
    // Stop external reads when the browser leaves. Database mutations retain their own idempotency receipts.
    req.once?.("aborted",()=>lifetime.abort());
    res.once?.("close",()=>{if(!res.writableEnded)lifetime.abort();});
    const request=new Request(cfg.origin+"/api/client-portal",{method:"POST",headers,signal:lifetime.signal});
    const {cookie,...data}=await createPortalService(cfg).api(request,body);
    return reply(res,200,data,cookie);
  }catch(e){
    const status=Number.isInteger(e?.status)&&e.status>=400&&e.status<600?e.status:503;
    const known={DOCUMENT_SECURITY_PENDING:"This document is awaiting a security check or is unavailable. Refresh the matter before trying again.",DOCUMENT_INTEGRITY_BLOCKED:"The stored document could not be verified. It remains unavailable.",EMAIL_NOT_READY:"Email delivery has not been activated for this practice. Your existing password still works.",PASSWORD_UPDATE_UNCERTAIN:"The password change could not be confirmed. Try signing in with your chosen password. If that fails, request a fresh recovery link.",PASSWORD_SIGNIN_REQUIRED:"Try signing in with your chosen password. For a new client account, reopen the original invitation and choose existing-account sign-in to finish activating access.",
      MFA_REQUIRED:"Verify your authenticator before opening practice records.",
      AUTH_PROOF_MFA_REQUIRED:"Verify your existing authenticator before changing your password.",
      MFA_SETUP_RESTART_REQUIRED:"Authenticator setup already started. Check its status, then choose Start again if you no longer have the QR code.",
      MFA_SETUP_CHANGED:"Authenticator setup changed. Refresh its status before continuing.",
      MFA_SETUP_UNCERTAIN:"Authenticator setup could not be confirmed. Check its status before starting again.",
      MFA_VERIFY_UNCERTAIN:"Authenticator verification could not be confirmed. Check your sign-in status before trying another code.",
      MFA_VERIFICATION_FAILED:"That code could not be verified. Enter the current six-digit code from your authenticator.",
      MFA_RATE_LIMITED:"Please wait before trying another authenticator code.",
      MFA_TOO_MANY_FACTORS:"Authenticator setup is paused because this account has too many pending factors. Contact the practice before trying again.",
      MFA_UNAVAILABLE:"Authenticator verification is unavailable. Contact the practice if this continues."};
    const publicMessage=known[e?.publicCode];
    return reply(res,status,{error:publicMessage||(status===503?"The portal service is unavailable. Refresh your records before retrying any interrupted change.":e.message||"The request was rejected."),...(publicMessage?{code:e.publicCode}:{})});
  }
}
