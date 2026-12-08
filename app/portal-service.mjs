import { authService } from "./portal-session.mjs";
import { Problem, requireThat, providerJson, value, uuid } from "./common.mjs";

const authorRoles = new Set(["review_operator", "attorney"]);
const allowedKinds = ["update","milestone","fee","document"];
const empty = () => ({ state:"signed_out" });
const isoDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const centavos = v => {
  requireThat(typeof v === "string" && /^\d{1,9}(\.\d{1,2})?$/.test(v),400,"Enter a valid peso amount.");
  const [whole,fraction=""]=v.split(".");
  const n=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  requireThat(Number.isSafeInteger(n)&&n>0,400,"Enter a positive amount.");
  return n;
};
export function createPortalService(cfg, { auth = authService(cfg), provider = providerJson } = {}) {
  async function rpc(user, name, args = {}) {
    const result = await provider(cfg.authUrl + "/rest/v1/rpc/calibugan_portal_" + name, {
      method:"POST",
      headers:{apikey:cfg.authKey, Authorization:"Bearer "+user.access,"Content-Type":"application/json"},
      body:JSON.stringify(args)
    });
    requireThat(result.ok,[401,403].includes(result.status)?403:result.status===400?400:503,
      [401,403].includes(result.status)?"This account is not permitted to access those records.":result.status===400?"The record did not pass validation.":"The records service is unavailable.");
    return result.data;
  }
  async function enrolled(user) {
    requireThat(await rpc(user,"enrolled")===true,403,"This account has not been approved for Calibugan.");
    return user;
  }
  async function identity(req) { return enrolled(await auth.identify(req)); }
  async function scoped(req, scope) {
    const user=await identity(req);
    requireThat(user.stepup,403,"Verify your authenticator before opening records.");
    const memberships=await rpc(user,"access");
    const membership=Array.isArray(memberships)&&memberships.find(m=>m.scope===scope);
    requireThat(membership,403,"This account has no access to this practice.");
    return {user,membership};
  }
  const api = async (req,b) => {
    requireThat(b && typeof b==="object"&&!Array.isArray(b),400,"Invalid request.");
    const op=b.op;
    if(op==="state"){
      let user;
      try { user=await identity(req); }
      catch(e){ if(e.status===401) return empty(); throw e; }
      if(!user.stepup) return {state:"mfa",hasAuthenticator:!!user.factors?.length};
      const memberships=await rpc(user,"access");
      requireThat(Array.isArray(memberships)&&memberships.length,403,"No approved practice access.");
      return {state:"ready",memberships};
    }
    if(op==="auth.password"){
      const result=await auth.action(req,op,b);
      requireThat(result.cookie,401,"Sign-in was rejected.");
      const signed=new Request(cfg.origin,{headers:{cookie:result.cookie.split(";")[0]}});
      await identity(signed);
      return {state:"signed_in",cookie:result.cookie};
    }
    if(op==="auth.logout"){
      // Clear this application's session even if the identity provider is unavailable.
      try {
        const user=await auth.identify(req);
        await provider(cfg.authUrl+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:cfg.authKey,Authorization:"Bearer "+user.access}});
      } catch {}
      return auth.action(req,op,b);
    }
    if(["auth.enroll","auth.mfa"].includes(op)){
      const user=await identity(req);
      requireThat(!user.stepup,409,"Authentication has already been verified.");
      return auth.action(req,op,b);
    }
    requireThat(["client","author","publish","revoke","document"].includes(op),404,"Unknown portal action.");
    requireThat(["review","live"].includes(b.scope),400,"Select a practice.");
    const {user,membership}=await scoped(req,b.scope);
    if(op==="client"||op==="document"){
      requireThat(["client","review_operator"].includes(membership.role),403,"This account has no recipient access.");
      const result=await rpc(user,op,{s:b.scope,...(op==="document"?{release:uuid(b.id)}:{})});
      if(op==="document")requireThat(result&&typeof result.text==="string",404,"The document is unavailable or has been revoked.");
      return {result};
    }
    requireThat(authorRoles.has(membership.role),403,"Only an authorized release manager can perform this action.");
    if(op==="author")return {result:await rpc(user,"author",{s:b.scope})};
    if(op==="revoke"){
      requireThat(b.confirmed===true,400,"Confirm the revocation.");
      requireThat(await rpc(user,"revoke",{s:b.scope,release:uuid(b.id),confirmed:true})===true,404,"The release is already revoked or unavailable.");
      return {ok:true};
    }
    requireThat(allowedKinds.includes(b.kind)&&b.confirmed===true,400,"Choose a release type and explicitly approve the snapshot.");
    const date=b.kind==="milestone"?b.date:null;
    requireThat(date===null||isoDate(date),400,"Enter a confirmed date.");
    const result=await rpc(user,"publish",{
      s:b.scope,target:uuid(b.recipient),k:b.kind,matter:value(b.matter,140),heading:value(b.title,160),message:value(b.body,10000),
      d:date,amount:b.kind==="fee"?centavos(b.amount):null,doc:b.kind==="document"?value(b.documentText,100000):null,confirmed:true
    });
    requireThat(typeof result==="string"&&/^[a-f\d-]{36}$/i.test(result),503,"The release could not be confirmed.");
    return {ok:true,id:result};
  };
  return {api};
}
