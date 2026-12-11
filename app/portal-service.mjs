import { createPrivateDocumentStore } from "./private-document-store.mjs";
import { textSnapshot, storeOriginal } from "./document-snapshot.mjs";
import { authService, readSession, hasMfa, mfaState, requireMfa, signInState } from "./portal-session.mjs";
import { DOCUMENT_OPERATIONS,documentAction,documentError,isChunkedDocument } from "./portal-documents.mjs";
import { onboardingOperations,createPortalOnboarding,clearOnboardingCookies } from "./portal-onboarding.mjs";
import { recoveryExport,recoveryError } from "./portal-recovery-bundle.mjs";
import { googleReference } from "../preview/ui/google-links.js";
import { Problem, requireThat, providerJson, value, uuid } from "./common.mjs";

import { matterWorkflow } from "./portal-workflows.mjs";

const authorRoles = new Set(["review_operator", "attorney"]);
const allowedKinds = ["update","milestone","fee","document"];
const empty = () => ({ state:"signed_out" });
const maxFileBytes=2097152;
const fileMime=new Set(["application/pdf","image/png","image/jpeg"]);
const validName=n=>typeof n==="string"&&n.length>=1&&n.length<=160&&!/[\x00-\x1f\x7f/\\]/.test(n);
const fileData=p=>{
  const name=value(p.name,160),mime=p.mime,base64=p.base64;
  requireThat(validName(name)&&fileMime.has(mime)&&typeof base64==="string"&&base64.length<=2796204&&base64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(base64),400,"Choose a PDF, PNG or JPEG file under 2 MiB.");
  const bytes=Buffer.from(base64,"base64");
  const sig=mime==="application/pdf"?"255044462d":mime==="image/png"?"89504e470d0a1a0a":"ffd8ff";
  requireThat(bytes.length>0&&bytes.length<=maxFileBytes&&bytes.toString("base64")===base64&&bytes.toString("hex",0,sig.length/2)===sig&&
   (mime==="application/pdf"?/\.pdf$/i.test(name):mime==="image/png"?/\.png$/i.test(name):/\.jpe?g$/i.test(name)),400,"The file type or contents do not match.");
  return {name,mime,base64};
};
const validDocument=x=>isChunkedDocument(x)||x&&(typeof x.text==="string"&&x.mime==="text/plain"||
  fileMime.has(x.mime)&&typeof x.base64==="string"&&x.base64.length<=2796204);
const isoDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const centavos = v => {
  requireThat(typeof v === "string" && /^\d{1,9}(\.\d{1,2})?$/.test(v),400,"Enter a valid peso amount.");
  const [whole,fraction=""]=v.split(".");
  const n=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  requireThat(Number.isSafeInteger(n)&&n>0,400,"Enter a positive amount.");
  return n;
};
export function createPortalService(cfg, { auth = authService(cfg), provider = providerJson, objectStore } = {}) {
  let store=objectStore;
  const privateStore=()=>store||(cfg.documentGateway?(store=createPrivateDocumentStore(cfg,{provider})):null);
  const onboarding=createPortalOnboarding(cfg,{auth,provider});
  async function rpc(user, name, args = {}) {
    const result = await provider(cfg.authUrl + "/rest/v1/rpc/calibugan_portal_" + name, {
      method:"POST",
      headers:{apikey:cfg.authKey, Authorization:"Bearer "+user.access,"Content-Type":"application/json"},
      body:JSON.stringify(args)
    });
    if(!result.ok){const issue=documentError(result.data?.code)||recoveryError(result.data?.code);if(issue)throw issue;}
    const conflict=["23505","40001"].includes(result.data?.code);
    requireThat(result.ok,conflict?409:[401,403].includes(result.status)?403:result.status===400?400:503,
      conflict?"The record changed or already exists. Refresh before continuing.":[401,403].includes(result.status)?"This account is not permitted to access those records.":result.status===400?"The record did not pass validation.":"The records service is unavailable.");
    return result.data;
  }
  async function enrolled(user) {
    requireThat(await rpc(user,"enrolled")===true,403,"This account has not been approved for Calibugan.");
    return user;
  }
  async function identity(req) { return enrolled(await auth.identify(req)); }
  async function scoped(req, scope) {
    const user=requireMfa(await identity(req));
    const memberships=await rpc(user,"access");
    const membership=Array.isArray(memberships)&&memberships.find(m=>m.scope===scope);
    requireThat(membership,403,"This account has no access to this practice.");
    return {user,membership};
  }
  const api = async (req,b) => {
    requireThat(b && typeof b==="object"&&!Array.isArray(b),400,"Invalid request.");
    const op=b.op;
    if(onboardingOperations.has(op))return onboarding.api(req,b);
    if(op==="state"){
      let user;
      try { user=await identity(req); }
      catch(e){ if(e.status===401) return empty(); throw e; }
      if(!hasMfa(user))return mfaState(user);
      const memberships=await rpc(user,"access");
      requireThat(Array.isArray(memberships)&&memberships.length,403,"No approved practice access.");
      const name=user.displayName||memberships.find(m=>typeof m?.name==="string"&&m.name.trim())?.name.trim()||user.email;
      return {state:"ready",account:{email:user.email,name},memberships};
    }
    if(op==="auth.password"){
      const result=await auth.action(req,op,b);
      requireThat(result.cookie,401,"Sign-in was rejected.");
      const signed=new Request(cfg.origin,{headers:{cookie:result.cookie.split(";")[0]}});
      const user=await identity(signed);
      return {...signInState(user),cookie:[result.cookie,...clearOnboardingCookies()]};
    }
    if(op==="auth.logout"||op==="auth.mfa.cancel"){
      // Clear this application's session even if the identity provider is unavailable.
      const endSession=async()=>{
        if(!readSession(req.headers.get("cookie")))return true;
        const user=await auth.identify(req);
        const ended=await provider(cfg.authUrl+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:cfg.authKey,Authorization:"Bearer "+user.access}});
        return ended.ok===true;
      };
      const revocations=await Promise.allSettled([onboarding.revokeProof(req),endSession()]);
      const unconfirmed=revocations.some(r=>r.status!=="fulfilled"||r.value!==true);
      const result=await auth.action(req,"auth.logout",b);
      return {...result,state:"signed_out",...(unconfirmed?{remoteRevocation:"unconfirmed"}:{}),cookie:[result.cookie,...clearOnboardingCookies()]};
    }
    if(op==="auth.mfa.enroll"||op==="auth.mfa.verify"){
      // Enrollment approval is checked before any factor mutation. AAL1 can
      // reach only this bounded authentication branch, never practice RPCs.
      await identity(req);
      const result=await auth.action(req,op,b);
      if(op==="auth.mfa.enroll")return result;
      requireThat(result.cookie,401,"Authenticator sign-in could not be completed.");
      const signed=new Request(cfg.origin,{headers:{cookie:result.cookie.split(";")[0]}});
      requireMfa(await identity(signed));
      return {state:"signed_in",cookie:[result.cookie,...clearOnboardingCookies()]};
    }
    requireThat(op==="matter.access"||op==="office.workflow"||DOCUMENT_OPERATIONS.has(op)||["client","author","publish","revoke","document","office","office.action","office.detail","office.search","office.file","office.resource","office.export","discovery.admin","discovery.plan"].includes(op),404,"Unknown portal action.");
    requireThat(["review","live"].includes(b.scope),400,"Select a practice.");
    const {user,membership}=await scoped(req,b.scope);
    if(op==="matter.access"){
      requireThat(["review_operator","attorney","paralegal"].includes(membership.role),403,"Staff membership required.");
      requireThat(["assignments","list","grant","revoke","report"].includes(b.action),400,"Invalid matter access operation.");
      const payload=b.payload || {};
      const fields=b.action==="assignments"?{}:{caseId:uuid(payload.caseId)};
      if(b.action==="grant")Object.assign(fields,{role:value(payload.role,16),email:value(payload.email,254),
        instruction:payload.instruction?value(payload.instruction,500):null,confirmed:payload.confirmed===true});
      if(b.action==="revoke")Object.assign(fields,{grantId:uuid(payload.grantId),confirmed:payload.confirmed===true});
      if(b.action==="report")Object.assign(fields,{grantId:uuid(payload.grantId),report:value(payload.report,1500)});
      return {result:await rpc(user,"matter_access",{s:b.scope,op:b.action,b:fields})};
    }
    if(DOCUMENT_OPERATIONS.has(op))return {result:await documentAction(op,b,{membership,rpc:(name,args)=>rpc(user,name,args),objectStore:privateStore()})};
    if(op==="office.workflow")return {result:await matterWorkflow(b,(name,args)=>rpc(user,name,args))};
    if(op==="office.export")return {result:await recoveryExport(b,{membership,rpc:(name,args)=>rpc(user,name,args)})};
    if(op==="client"||op==="document"){
      const ownClientAccess=["client","review_operator"].includes(membership.role)||
        (membership.scope==="live"&&membership.role==="attorney"&&membership.client_access===true);
      requireThat(ownClientAccess,403,"This account has no recipient access.");
      const result=await rpc(user,op,{s:b.scope,...(op==="document"?{release:uuid(b.id)}:{})});
      if(op==="document")requireThat(validDocument(result),404,"The document is unavailable or has been revoked.");
      return {result};
    }
    requireThat(authorRoles.has(membership.role),403,"Only an authorized release manager can perform this action.");
    if(op==="discovery.plan"){
      requireThat(b.scope==="live",403,"Live-practice approval is required.");
      requireThat(["list","review"].includes(b.action)&&b.payload&&typeof b.payload==="object"&&!Array.isArray(b.payload),
        400,"Invalid plan evidence request.");
      const result=await provider(cfg.authUrl+"/rest/v1/rpc/calibugan_discovery_plan_admin",{
        method:"POST",headers:{apikey:cfg.authKey,Authorization:"Bearer "+user.access,"Content-Type":"application/json"},
        body:JSON.stringify({op:b.action,payload:b.payload})
      });
      const code=result.data?.code;
      requireThat(result.ok,["40001"].includes(code)?409:[401,403].includes(result.status)?403:code==="22023"?400:503,
        code==="40001"?"This plan evidence was already reviewed. Refresh before deciding again.":
        [401,403].includes(result.status)?"This account cannot review Calibugan plan evidence.":
        code==="22023"?"Check the proposed review decision.":"The plan evidence service is unavailable.");
      return {result:result.data};
    }
    if(op==="discovery.admin"){
      requireThat(b.scope==="live",403,"Live practice access required.");
      requireThat(["list","invite","revoke","history","file.part"].includes(b.action)&&b.payload&&typeof b.payload==="object"&&!Array.isArray(b.payload),
        400,"Invalid discovery action.");
      const result=await provider(cfg.authUrl+"/rest/v1/rpc/calibugan_discovery_admin",{
        method:"POST",headers:{apikey:cfg.authKey,Authorization:"Bearer "+user.access,"Content-Type":"application/json"},
        body:JSON.stringify({s:b.scope,op:b.action,payload:b.payload})
      });
      requireThat(result.ok,[401,403].includes(result.status)?403:result.data?.code==="22023"?400:503,
        [401,403].includes(result.status)?"This account cannot access discovery records.":
        result.data?.code==="22023"?"Invalid discovery request.":"The discovery records service is unavailable.");
      return {result:result.data};
    }
    if(op==="author")return {result:await rpc(user,"author",{s:b.scope})};
    if(op==="office"){
      const [result,inquiries]=await Promise.all([rpc(user,"office",{s:b.scope}),rpc(user,"inquiries",{s:b.scope})]);
      return {result:{...result,inquiries}};
    }
    if(op==="office.detail")return {result:await rpc(user,"case_detail",{s:b.scope,target:uuid(b.id)})};
    if(op==="office.search")return {result:await rpc(user,"search",{s:b.scope,term:value(b.term,120,2),exclude:b.exclude?uuid(b.exclude):null})};
    if(op==="office.file"){
      const result=await rpc(user,"file",{s:b.scope,target:uuid(b.id)});
      requireThat(validDocument(result),404,"The private file is unavailable.");
      return {result};
    }
    if(op==="office.resource"){
      const p=b.payload,a=b.action;
      requireThat(p&&typeof p==="object"&&!Array.isArray(p),400,"Invalid resource.");
      const fields={caseId:uuid(p.caseId),id:uuid(p.id)};
      if(a==="file.add"){
        const {name,mime,base64}=fileData(p);
        return {result:await storeOriginal({...fields,scope:b.scope,name,mime,bytes:Buffer.from(base64,"base64")},
          {membership,rpc:(name,args)=>rpc(user,name,args),objectStore:privateStore()})};
      }
      else if(a==="google.add"){
        const normalized=googleReference(p.url);
        requireThat(normalized,400,"Use a supported Google Docs, Sheets, Slides or Drive link.");
        Object.assign(fields,{title:value(p.title,160),url:normalized.url});
      }else if(a!=="google.remove")throw new Problem(404,"Unknown resource action.");
      return {result:await rpc(user,"resource_action",{s:b.scope,op:a,b:fields})};
    }
    if(op==="office.action"){
      const a=b.action,p=b.payload;
      requireThat(p&&typeof p==="object"&&!Array.isArray(p),400,"Invalid office record.");
      let fields;
      if(["inquiry.import","inquiry.dismiss"].includes(a)){
        fields={id:uuid(p.id)};
        if(a==="inquiry.import")Object.assign(fields,{caseId:uuid(p.caseId),reference:value(p.reference,40),title:value(p.title,140),category:value(p.category,100),parties:value(p.parties,1000),summary:value(p.summary,4000)});
        else fields.reason=value(p.reason,1000);
        return {result:await rpc(user,"inquiry_action",{s:b.scope,op:a,b:fields})};
      }
      if(a==="case.create"){
        fields={id:uuid(p.id),recipient:p.recipient?uuid(p.recipient):null,reference:value(p.reference,40),title:value(p.title,140),category:value(p.category,100),parties:value(p.parties,1000),summary:value(p.summary,4000)};
      }else{
        const caseId=uuid(p.caseId);
        if(a==="case.transition")fields={caseId,expected:value(p.expected,40),stage:value(p.stage,40),reason:value(p.reason,2000)};
        else if(a==="case.recipient")fields={caseId,recipient:uuid(p.recipient),reason:value(p.reason,2000)};
        else if(a==="work.create"){
          requireThat(["task","deadline","hearing","appointment"].includes(p.kind),400,"Select work type.");
          requireThat(p.kind==="task"&&!p.due||isoDate(p.due),400,"Enter a valid date.");
          fields={caseId,id:uuid(p.id),kind:p.kind,label:value(p.label,200),due:p.due||null,source:value(p.source,1000)};
        }else if(a==="work.transition")fields={caseId,id:uuid(p.id),expected:value(p.expected,40),state:value(p.state,40),reason:value(p.reason,2000)};
        else if(a==="work.revise"){
          requireThat(isoDate(p.due),400,"Enter a valid revised date.");
          fields={caseId,id:uuid(p.id),expected:value(p.expected,40),due:p.due,source:value(p.source,1000)};
        }else if(a==="entry.add"){
          requireThat(["note","draft","fee","expense"].includes(p.kind),400,"Select a record type.");
          fields={caseId,id:uuid(p.id),kind:p.kind,title:value(p.title,160),body:value(p.body,10000),amount:["fee","expense"].includes(p.kind)?centavos(p.amount):null};
        }else throw new Problem(404,"Unknown office action.");
      }
      return {result:await rpc(user,"office_action",{s:b.scope,op:a,b:fields})};
    }
    if(op==="revoke"){
      requireThat(b.confirmed===true,400,"Confirm the revocation.");
      requireThat(await rpc(user,"revoke",{s:b.scope,release:uuid(b.id),confirmed:true})===true,404,"The release is already revoked or unavailable.");
      return {ok:true};
    }
    requireThat(allowedKinds.includes(b.kind)&&b.confirmed===true,400,"Choose a release type and explicitly approve the snapshot.");
    if(b.kind==="document"&&b.fileId){
      requireThat(!b.documentText,400,"Choose exactly one approved document.");
      const args={s:b.scope,target:uuid(b.recipient),heading:value(b.title,160),message:value(b.body,10000),case_id:uuid(b.caseId),file_id:uuid(b.fileId),confirmed:true,request_id:uuid(b.requestId)};
      let result;
      try { result=await rpc(user,"publish_file",args); }
      catch(error){
        if(error.publicCode!=="DOCUMENT_COPY_REQUIRED")throw error;
        const store=privateStore();
        requireThat(store,503,"Private document storage is temporarily unavailable.");
        const copied=await store.migrate({rpc:(name,payload)=>rpc(user,name,payload),scope:b.scope,id:args.file_id});
        if(copied.availability!=="available")return {ok:false,state:"awaiting_scan",fileId:args.file_id};
        result=await rpc(user,"publish_file",args);
      }
      requireThat(typeof result==="string"&&/^[a-f\d-]{36}$/i.test(result),503,"The release could not be confirmed.");
      return {ok:true,id:result};
    }
    if(b.kind==="document"){
      const target=uuid(b.recipient),title=value(b.title,160),message=value(b.body,10000);
      const requestId=uuid(b.requestId);
      requireThat(b.caseId||b.scope==="review",400,"Choose the engaged matter for this snapshot.");
      const caseId=b.caseId?uuid(b.caseId):uuid(await rpc(user,"review_snapshot_matter",{matter:value(b.matter,140),target}));
      const {bytes,sourceHash}=textSnapshot(b.documentText);
      const name=title.replace(/[\x00-\x1f\x7f/\\]/g," ").slice(0,150).trim()+".pdf";
      const context={membership,rpc:(name,args)=>rpc(user,name,args),objectStore:privateStore()};
      const stored=await storeOriginal({scope:b.scope,id:requestId,caseId,name,mime:"application/pdf",bytes},context);
      await context.objectStore.attestText(requestId,bytes,sourceHash);
      if(stored.availability!=="available")return {ok:false,state:"awaiting_scan",fileId:requestId};
      const result=await rpc(user,"publish_text_snapshot",{s:b.scope,target,heading:title,message,case_id:caseId,
        file_id:requestId,confirmed:true,request_id:requestId,source_sha256:sourceHash});
      requireThat(typeof result==="string"&&/^[a-f\d-]{36}$/i.test(result),503,"The release could not be confirmed.");
      return {ok:true,id:result};
    }
    const common={s:b.scope,target:uuid(b.recipient),k:b.kind,heading:value(b.title,160),message:value(b.body,10000),
      amount:b.kind==="fee"?centavos(b.amount):null,doc:null,confirmed:true};
    let result;
    if(b.caseId){
      result=await rpc(user,"publish_case",{...common,case_id:uuid(b.caseId),work_id:b.kind==="milestone"?uuid(b.workId):null,request_id:uuid(b.requestId)});
    }else{
      requireThat(b.scope==="review",400,"An approved matter is required.");
      const date=b.kind==="milestone"?b.date:null;
      requireThat(date===null||isoDate(date),400,"Enter a confirmed date.");
      result=await rpc(user,"publish",{...common,matter:value(b.matter,140),d:date});
    }
    requireThat(typeof result==="string"&&/^[a-f\d-]{36}$/i.test(result),503,"The release could not be confirmed.");
    return {ok:true,id:result};
  };
  return {api};
}
