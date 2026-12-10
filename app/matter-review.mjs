import { assist, approvedEffects, checkDraft } from "./matter-assistance.mjs";
import { requireThat, uuid, value, choice } from "./common.mjs";
import { analyzeOrder } from "../preview/matter-impact.js";
import { researchAction } from "./matter-research.mjs";
const iso = v => {
  if (!v) return null;
  requireThat(typeof v==="string" && /^[1-9]\d{3}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v,400,"Enter a valid calendar date.");
  return v;
};
// Authorization and record versions are checked again inside each RPC. The
// client is never trusted to supply the results of an impact assessment.
export async function matterCommand(body,context) {
  const {rpc,env,signal}=context;
  const {scope:s,action:op,payload:p,op:route}=body;
  requireThat(p && typeof p==="object" && !Array.isArray(p) && Buffer.byteLength(JSON.stringify(p))<=260000,400,"Check the review details.");
  if(route==="office.research"){
    const checkedRPC=async(name,args)=>{
      if(op==="draft"&&p.assistance&&args.op==="draft"){
        await checkDraft({...context,s},p);
        args.b.requireScan=true;
      }
      return rpc(name,args);
    };
    return researchAction(op,p,{scope:s,rpc:checkedRPC,env,signal});
  }
  if(route==="office.team"){
    choice(op,["list","detail","grant","revoke","assign","acknowledge","report","close","reopen","reassign"]);
    return rpc("team",{s,op,b:p});
  }
  if(op==="assist")return assist({...context,s},p);
  choice(op,["queue","detail","link","unlink","propose","decide","resolve","publish"]);
  const run=(action,b)=>rpc("review",{s,op:action,b});
  if(op==="queue")return run(op,{});
  const caseId=uuid(p.caseId);
  if(op==="detail")return run(op,{caseId,...(p.focus?{focus:uuid(p.focus)}:{})});
  requireThat(p.confirmed===true,400,"Confirm this change before saving.");
  const common={caseId,confirmed:true,requestId:uuid(p.requestId)};
  if(op==="link"||op==="unlink")return run(op,{...common,workId:uuid(p.workId),type:choice(p.type,["brief","draft","note","task","date","release"]),target:uuid(p.target)});
  if(op==="publish")return run(op,{...common,recipient:uuid(p.recipient),recipientName:value(p.recipientName,120),matterTitle:value(p.matterTitle,140),body:value(p.body,1500),expectedDate:iso(p.expectedDate),changeId:uuid(p.changeId)});
  if(op==="propose"){
    const packet=await run("detail",{caseId});
    const passage=value(p.passage,3000),workId=p.workId?uuid(p.workId):null,newDate=iso(p.newDate);
    const fileId=uuid(p.fileId), fileHash=value(p.fileHash,64,64), frame=value(p.frame,64,64);
    requireThat(packet.frame===frame && packet.fileHashes?.[fileId]===fileHash &&
      packet.detail?.files?.some(file=>file.id===fileId && file.can_download===true),
      409,"The original or the matter changed. Refresh and check the source again.");
    const check=analyzeOrder({...packet,text:passage,selectedWorkId:workId,newDate});
    if(p.assistance)await approvedEffects({...context,s},p,packet,check.impacts);
    requireThat(!packet.incomplete && check.impacts.length<=100,409,"This file exceeds the review limit. Inspect the complete matter separately.");
    const flags = [...new Set([...(p.uncertainty?[value(p.uncertainty,1000)]:[]),...check.warnings])].join(" ");
    requireThat(!signal?.aborted,409,"Review interrupted. Refresh the matter before trying again.");
    return run(op,{...common,fileId,fileHash,frame,locator:value(p.locator,150),
      sourceChannel:choice(p.sourceChannel||"upload",["upload","email","hand","other"]),
      receivedOn:iso(p.receivedOn),sourceVersion:p.sourceVersion?value(p.sourceVersion,120):null,
      supersedes:p.supersedes?uuid(p.supersedes):null,
      passage,workId,newDate,summary:value(p.summary,4000),uncertainty:flags.slice(0,1800),impacts:check.impacts});
  }
  requireThat(Number.isSafeInteger(p.version)&&p.version>0,400,"Refresh this decision.");
  const decision={...common,changeId:uuid(p.changeId),version:p.version,reason:value(p.reason,1500)};
  if(op==="resolve")return run(op,{...decision,findingId:uuid(p.findingId),replacement:p.replacement?.trim()?value(p.replacement,10000):null});
  if(choice(p.decision,["approve","reject","defer"])!=="approve")return run(op,{...decision,decision:p.decision});
  return run(op,{...decision,decision:"approve",summary:value(p.summary,4000),newDate:iso(p.newDate),assignee:uuid(p.assignee),grantId:p.grantId?uuid(p.grantId):null,task:value(p.task,500),due:iso(p.due)});
}
