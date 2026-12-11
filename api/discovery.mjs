import { providerJson, Problem } from "../app/common.mjs";
import { portalHosts } from "../app/portal-host.mjs";

const operations = new Set(["open","save","submit","file.begin","file.part","file.complete","file.remove"]);
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;

export function createDiscoveryHandler({env=process.env,provider=providerJson}={}){
  return async function handler(req,res){
    function reply(status,data){
      res.statusCode=status;
      res.setHeader("Content-Type","application/json; charset=utf-8");
      res.setHeader("Cache-Control","no-store, private");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Referrer-Policy","no-referrer");
      res.end(JSON.stringify(data));
    }
    try{
      const host=String(req.headers.host||"").toLowerCase();
      if(!portalHosts(env).includes(host))throw new Problem(404,"Unknown Calibugan host.");
      const origin="https://"+host,authUrl=env.CALIBUGAN_AUTH_URL,authKey=env.CALIBUGAN_AUTH_KEY;
      if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(authUrl||"")||!authKey)
        throw new Problem(503,"Questionnaire is unavailable.");
      if(req.method==="GET")return reply(200,{status:"available"});
      if(req.method!=="POST")throw new Problem(405,"Method not allowed.");
      if(req.headers.origin!==origin)throw new Problem(403,"Open the questionnaire from its original link.");
      if(req.headers["sec-fetch-site"]&&!["same-origin","none"].includes(req.headers["sec-fetch-site"]))
        throw new Problem(403,"Cross-site requests are not permitted.");
      if(!String(req.headers["content-type"]||"").startsWith("application/json"))
        throw new Problem(415,"JSON required.");
      let body=req.body;
      if(body==null){
        let size=0,parts=[];
        for await(const chunk of req){
          size+=chunk.length;if(size>900000)throw new Problem(413,"Upload part is too large.");
          parts.push(chunk);
        }
        body=Buffer.concat(parts).toString("utf8");
      }
      if(typeof body==="string"||Buffer.isBuffer(body)){
        if(Buffer.byteLength(body)>900000)throw new Problem(413,"Upload part is too large.");
        try{body=JSON.parse(String(body));}catch{throw new Problem(400,"Invalid request.");}
      }
      if(body&&typeof body==="object"&&Buffer.byteLength(JSON.stringify(body))>900000)
        throw new Problem(413,"Request too large.");
      if(!body||typeof body!=="object"||Array.isArray(body)||
         !operations.has(body.op)||!tokenPattern.test(body.token||"")||
         !body.payload||typeof body.payload!=="object"||Array.isArray(body.payload))
        throw new Problem(400,"Invalid questionnaire request.");
      const response=await provider(authUrl+"/rest/v1/rpc/calibugan_discovery_public",{
        method:"POST",headers:{apikey:authKey,"Content-Type":"application/json"},
        body:JSON.stringify({op:body.op,token:body.token,payload:body.payload})
      });
      if(!response.ok){
        const code=response.data?.code;
        if(code==="PDI01")throw new Problem(404,"This private invitation is unavailable or has expired.");
        if(code==="PDI02")throw new Problem(409,"This questionnaire has already been submitted.");
        if(code==="PDI03")throw new Problem(409,"Complete or remove unfinished attachments before submitting.");
        if(code==="PDI04")throw new Problem(413,"The attachment limit has been reached.");
        if(code==="PDI05")throw new Problem(422,"The attachment failed file-integrity verification.");
        if(code==="PDI06")throw new Problem(409,"Another saved version exists. Your unsynced work remains protected; review the differences before saving.");
        if(code==="23505")throw new Problem(409,"This attachment reference was already used.");
        if(code==="22023")throw new Problem(400,"Check the answer or file and try again.");
        if(code==="42501")throw new Problem(403,"This action is not authorized.");
        throw new Problem(503,"The questionnaire service could not confirm your request. Try again without starting over.");
      }
      return reply(200,{result:response.data});
    }catch(e){
      const code=e instanceof Problem?e.status:503;
      return reply(code,{error:e instanceof Problem?e.message:"The questionnaire service is temporarily unavailable."});
    }
  };
}
export default createDiscoveryHandler();
