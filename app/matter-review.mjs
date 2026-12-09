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
export async function matterCommand(body,{rpc,env}) {
  const {scope:s,action:op,payload:p,op:route}=body;
  requireThat(p && typeof p==="object" && !Array.isArray(p) && Buffer.byteLength(JSON.stringify(p))<=260000,400,"Check the review details.");
  if(route==="office.research")return researchAction(op,p,{scope:s,rpc,env});
  if(route==="office.team"){
    choice(op,["list","detail","grant","revoke","assign","acknowledge","report","close","reopen","reassign"]);
    return rpc("team",{s,op,b:p});
  }
  choice(op,["queue","detail","link","unlink","propose","decide","resolve","publish"]);
  const run=(action,b)=>rpc("review",{s,op:action,b});
  if(op==="queue")return run(op,{});
  const caseId=uuid(p.caseId);
  if(op==="detail")return run(op,{caseId,...(p.focus?{focus:uuid(p.focus)}:{})});
  requireThat(p.confirmed===true,400,"Confirm this change before saving.");
  const common={caseId,confirmed:true,requestId:uuid(p.requestId)};
  if(op==="link"||op==="unlink")return run(op,{...common,workId:uuid(p.workId),type:choice(p.type,["brief","draft","note","task","date","release"]),target:uuid(p.target)});
  if(op==="publish")return run(op,{...common,recipient:uuid(p.recipient),body:value(p.body,1500),expectedDate:iso(p.expectedDate),changeId:uuid(p.changeId)});
  if(op==="propose"){
    const packet=await run("detail",{caseId});
    const passage=value(p.passage,3000),workId=p.workId?uuid(p.workId):null,newDate=iso(p.newDate);
    const check=analyzeOrder({text:passage,selectedWorkId:workId,newDate,...packet});
    requireThat(!packet.incomplete && check.impacts.length<=100,409,"This file exceeds the review limit. Inspect the complete matter separately.");
    const flags = [...new Set([...(p.uncertainty?[value(p.uncertainty,1000)]:[]),...check.warnings])].join(" ");
    return run(op,{...common,fileId:uuid(p.fileId),fileHash:value(p.fileHash,64,64),frame:value(p.frame,64,64),locator:value(p.locator,150),
      passage,workId,newDate,summary:value(p.summary,4000),uncertainty:flags.slice(0,1800),impacts:check.impacts});
  }
  requireThat(Number.isSafeInteger(p.version)&&p.version>0,400,"Refresh this decision.");
  const decision={...common,changeId:uuid(p.changeId),version:p.version,reason:value(p.reason,1500)};
  if(op==="resolve")return run(op,{...decision,findingId:uuid(p.findingId),replacement:p.replacement?.trim()?value(p.replacement,10000):null});
  if(choice(p.decision,["approve","reject"])==="reject")return run(op,{...decision,decision:"reject"});
  return run(op,{...decision,decision:"approve",summary:value(p.summary,4000),newDate:iso(p.newDate),assignee:uuid(p.assignee),task:value(p.task,500),due:iso(p.due)});
}
