import { createPublicInquiry, inquiryNetwork } from "../app/public-inquiry.mjs";
import { portalHosts } from "../app/portal-host.mjs";
import { Problem } from "../app/common.mjs";

function reply(res,status,data) {
  res.statusCode=status;
  res.setHeader("Content-Type","application/json; charset=utf-8");
  res.setHeader("Cache-Control","no-store, private");
  res.setHeader("X-Content-Type-Options","nosniff");
  if(status===429)res.setHeader("Retry-After","3600");
  res.end(JSON.stringify(data));
}
export function createInquiryHandler({env=process.env,service=createPublicInquiry}={}) {
  return async function handler(req,res) {
    try {
      const host=String(req.headers.host||"").toLowerCase();
      if(!portalHosts(env).includes(host))throw new Problem(404,"Unknown practice host.");
      const origin="https://"+host,authUrl=env.CALIBUGAN_AUTH_URL,authKey=env.CALIBUGAN_AUTH_KEY,inquiryKey=env.CALIBUGAN_INQUIRY_KEY;
      if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(authUrl||"")||!authKey)throw new Problem(503,"The consultation service is temporarily unavailable.");
      if(!["GET","POST"].includes(req.method))throw new Problem(405,"Method not allowed.");
      if(req.method==="POST"&&req.headers.origin!==origin)throw new Problem(403,"Request origin rejected.");
      if(req.headers["sec-fetch-site"]&&!["same-origin","none"].includes(req.headers["sec-fetch-site"]))throw new Problem(403,"Open the form on the practice website.");
      const ip=inquiryNetwork(req),api=service({origin,authUrl,authKey,inquiryKey});
      if(req.method==="GET")return reply(res,200,await api.prepare(ip));
      if(!String(req.headers["content-type"]||"").startsWith("application/json"))throw new Problem(415,"JSON required.");
      let body=req.body;
      if(body==null){let chunks="",bytes=0;for await(const chunk of req){bytes+=Buffer.byteLength(chunk);if(bytes>8192)throw new Problem(413,"Request too large.");chunks+=chunk;}body=chunks;}
      if(typeof body==="string"||Buffer.isBuffer(body)) {
        if(Buffer.byteLength(body)>8192)throw new Problem(413,"Request too large.");
        try{body=JSON.parse(body.toString());}catch{throw new Problem(400,"Invalid JSON.");}
      }
      if(Buffer.byteLength(JSON.stringify(body)||"")>8192)throw new Problem(413,"Request too large.");
      return reply(res,200,await api.submit(body,ip));
    }catch(error) {
      const status=error instanceof Problem?error.status:503;
      // Provider errors, credentials, payloads and account identifiers never enter the response.
      return reply(res,status,{error:error instanceof Problem?error.message:"Your request could not be confirmed. Retry the same form before starting another request."});
    }
  };
}
// Transition candidate: a changed display name does not authorize the former inbox.
// Keep the original factory for isolated tests and reviewed future activation.
export default function firmTransitionInquiry(req,res) {
  return reply(res,503,{error:"Online intake is not enabled for this practice. Contact the office directly."});
}
