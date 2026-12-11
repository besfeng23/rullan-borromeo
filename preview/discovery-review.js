const $=id=>document.getElementById(id);
const labels=[
  "Your Google Sheet","Your usual government transactions",
  "Complications and escalation","Documents and proof","Lawyer and client progress reporting"
];
let records=[],busy=false;
function notice(message){$("message").textContent=message;$("message").hidden=!message;}
function busySet(value){busy=value;$("invite").disabled=value;$("refresh").disabled=value;$("copy").disabled=value;}
async function call(op,fields={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch("/api/client-portal",{method:"POST",cache:"no-store",credentials:"same-origin",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({op,...fields}),signal:controller.signal});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"Request could not be confirmed.");
    return data;
  }catch(e){if(e.name==="AbortError")throw new Error("The server did not respond. Refresh before retrying.");throw e;}
  finally{clearTimeout(timer);}
}
const admin=(action,payload={})=>call("discovery.admin",{scope:"live",action,payload}).then(x=>x.result);
const planApi=(action,payload={})=>call("discovery.plan",{scope:"live",action,payload}).then(x=>x.result);
let planState=null;
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;}
const formatDate=x=>x?new Intl.DateTimeFormat("en-PH",{day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:"Asia/Manila"}).format(new Date(x)):"";
function nameLabel(item){return item.name?.trim()?item.name+" · "+item.label:item.label;}
function b64Bytes(s){
  const str=atob(s),out=new Uint8Array(str.length);
  for(let i=0;i<str.length;i++)out[i]=str.charCodeAt(i);
  return out;
}
async function fileBlob(file){
  const chunks=[];
  for(let i=0;i<file.parts;i++){
    const data=await admin("file.part",{id:file.id,index:i});
    if(!data?.base64)throw new Error("File access was not confirmed.");
    chunks.push(b64Bytes(data.base64));
  }
  const blob=new Blob(chunks,{type:file.mime});
  if(blob.size!==file.size)throw new Error("File size mismatch. Do not use this copy.");
  const hash=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
  const computed=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
  if(computed!==file.sha256)throw new Error("File integrity mismatch. Do not use this copy.");
  return blob;
}
async function showFile(file,holder,button){
  if(busy)return;button.disabled=true;button.textContent="Loading original…";notice("");
  try{
    const blob=await fileBlob(file),url=URL.createObjectURL(blob);
    holder.querySelectorAll(".file-preview,audio").forEach(n=>{if(n.dataset.url)URL.revokeObjectURL(n.dataset.url);n.remove();});
    if(file.mime.startsWith("image/")){
      const img=el("img","file-preview");img.src=url;img.alt="Authorized screenshot: "+file.name;img.dataset.url=url;holder.append(img);
    }else if(file.mime.startsWith("audio/")){
      const audio=el("audio");audio.src=url;audio.controls=true;audio.preload="metadata";audio.dataset.url=url;holder.append(audio);
    }
    button.textContent="Open original";
  }catch(e){notice(e.message);button.textContent="Retry attachment";}
  finally{button.disabled=false;}
}
function makeRecord(r){
  const details=el("details","record"),summary=el("summary");
  const left=el("div"),label=el("span","record-label",nameLabel(r)),meta=el("span","record-meta","Created "+formatDate(r.createdAt)+" · "+(r.submittedAt?"Submitted "+formatDate(r.submittedAt):"Draft saved"+(r.updatedAt?" "+formatDate(r.updatedAt):"")));
  left.append(label,meta);
  const badge=el("span","record-state"+(r.submittedAt?" done":""),r.revoked?"Link closed":r.submittedAt?"Submitted":"Draft");
  summary.append(left,badge);details.append(summary);
  const content=el("div","record-detail");
  for(let q=1;q<=5;q++){
    const section=el("section","answer-block");
    section.append(el("h3",null,q+". "+labels[q-1]));
    const answer=String(r.answers?.[String(q)]||"").trim();
    section.append(el("p",null,answer||"No written answer."));
    const attachments=r.files?.filter(f=>f.question===q)||[];
    if(attachments.length){
      const wrap=el("div","answer-files");
      for(const file of attachments){
        const holder=el("div"),button=el("button","file-action",(file.mime.startsWith("audio/")?"Listen":"View")+" · "+file.name);
        button.type="button";button.addEventListener("click",()=>showFile(file,holder,button));
        holder.append(button);wrap.append(holder);
      }
      section.append(wrap);
    }
    content.append(section);
  }
  const footer=el("div","record-footer");
  footer.append(el("span",null,"Invite expires "+formatDate(r.expiresAt)));
  if(!r.revoked){
    const revoke=el("button","revoke","Revoke invitation");revoke.type="button";
    revoke.addEventListener("click",async()=>{
      if(!confirm("Revoke this private link? Existing responses stay on record, but the participant will lose access."))return;
      notice("");revoke.disabled=true;
      try{await admin("revoke",{id:r.id});await refresh();}catch(e){notice(e.message);}finally{revoke.disabled=false;}
    });
    footer.append(revoke);
  }
  const prior=el("div","answer-history");
  const previous=el("button","file-action","View saved answer history");
  previous.type="button";previous.addEventListener("click",async()=>{
    if(previous.disabled)return;
    previous.disabled=true;previous.textContent="Loading saved versions…";notice("");
    try{
      const history=await admin("history",{id:r.id});
      if(!Array.isArray(history))throw Error("Previous versions could not be confirmed.");
      prior.replaceChildren();
      if(!history.length)prior.append(el("p",null,"No saved revisions yet."));
      for(const version of history){
        const item=el("details","history-item");
        const summary=el("summary",null,"Revision "+version.revision+" · "+formatDate(version.savedAt));
        item.append(summary);
        const answerText=el("div","difference");
        answerText.append(el("p",null,"Name: "+(version.name||"(not supplied)")));
        for(let i=1;i<=5;i++){
          const line=el("p");
          line.append(el("strong",null,labels[i-1]),document.createTextNode(String(version.answers?.[String(i)]||"(blank)")));
          answerText.append(line);
        }
        item.append(answerText);prior.append(item);
      }
      previous.textContent="Refresh saved history";
    }catch(e){notice(e.message);previous.textContent="Retry saved history";}
    finally{previous.disabled=false;}
  });
  content.append(previous,prior);
  content.append(footer);details.append(content);
  return details;
}
function renderPlan(){
  const root=$("plan-evidence");root.replaceChildren();
  const message=$("plan-automation-status");
  if(!planState){message.textContent="Plan evidence is temporarily unavailable. Original responses remain stored and accessible below.";return;}
  const evidence=Array.isArray(planState.evidence)?planState.evidence:[];
  const processing=Array.isArray(planState.processing)?planState.processing:[];
  const aiSummaries=Array.isArray(planState.aiSummaries)?planState.aiSummaries:[];
  const aiItems=aiSummaries.flatMap(summary=>
    Array.isArray(summary.analysis?.findings)?
      summary.analysis.findings.map(item=>({...item,inviteId:summary.inviteId,
        processor:summary.processor,processedAt:summary.processedAt})):[]);

  const waiting=evidence.filter(item=>item.status==="awaiting_review").length;
  const accepted=evidence.filter(item=>item.status==="accepted").length;
  const pendingAI=processing.filter(item=>item.state==="awaiting_processor").length;
  message.textContent=evidence.length?
    waiting+" evidence link"+(waiting===1?"":"s")+" awaiting review · "+accepted+
    " accepted into working-plan history. "+(pendingAI?
    "AI synthesis has not yet run; the source mapping is automatic.":""):
    "No submitted questionnaire evidence yet. Draft responses stay private and are not promoted into the plan.";
  const sections=Array.isArray(planState.baseline)?planState.baseline:[];
  for(const section of sections){
    const impacts=evidence.filter(item=>item.section===section.section);
    const detail=el("details","plan-record");
    if(impacts.length)detail.open=true;
    const summary=el("summary");
    const head=el("span","plan-record-title",section.section+". "+section.title);
    const count=el("span","record-state",impacts.length+" source"+(impacts.length===1?"":"s"));
    summary.append(head,count);
    const description=el("p","plan-baseline",section.baseline);
    detail.append(summary,description);
    if(!impacts.length){
      detail.append(el("p","plan-empty","No new evidence for this section."));root.append(detail);continue;
    }
    for(const item of impacts){
      const entry=el("div","plan-impact");
      const small=el("p","plan-source","SOURCE · "+item.sourceLabel+" · Question "+item.question+
        " · Submitted "+formatDate(item.submittedAt)+" · Revision "+item.revision);
      const question=el("p","plan-question",labels[item.question-1]||"Paralegal answer");
      const answer=el("p","plan-answer",String(item.answer||"").trim()||"No written answer; original attachment only.");
      entry.append(small,question,answer);
      if(Array.isArray(item.files)&&item.files.length){
        const fileText=item.files.map(x=>x.name+" ("+(x.mime.startsWith("audio/")?"voice note":"image")+")").join("; ");
        entry.append(el("p","plan-source","Attached originals: "+fileText+". Open saved responses below to inspect."));
      }
      entry.append(el("p","plan-source","State: "+(item.status==="accepted"?"Accepted into working-plan evidence":item.status==="rejected"?"Not adopted":"Awaiting attorney review")));
      if(item.status==="awaiting_review"){
        const note=document.createElement("textarea");note.className="plan-review-note";
        note.rows=2;note.maxLength=2000;note.placeholder="Review note (why this affects the plan; no new legal claims)";
        note.setAttribute("aria-label","Plan review note");
        const choices=el("div","plan-actions");
        for(const choice of [["accepted","Accept as evidence"],["rejected","Reject proposed link"]]){
          const button=el("button",choice[0]==="accepted"?"file-action primary":"file-action",choice[1]);
          button.type="button";
          button.addEventListener("click",async()=>{
            if(busy)return;const content=note.value.trim();
            if(choice[0]==="accepted"&&content.length<5){
              notice("Include a brief reason before accepting a plan update.");note.focus();return;
            }
            if(!confirm(choice[0]==="accepted"?
              "Record this original paralegal statement as approved evidence in the working plan? The agreed specification remains unchanged.":
              "Reject this proposed plan link? The original response and source evidence remain stored."))return;
            notice("");busySet(true);
            try{
              const result=await planApi("review",{id:item.id,decision:choice[0],note:content});
              if(!result?.updated)throw Error("Plan review was not confirmed.");
              await refresh();
            }catch(e){notice(e.message);}finally{busySet(false);}
          });
          choices.append(button);
        }
        entry.append(note,choices);
      }else if(item.note){
        entry.append(el("p","plan-source","Reviewer note: "+item.note));
      }
      detail.append(entry);
    }
    const suggestions=aiItems.filter(f=>f.section===section.section).slice(0,12);
    if(suggestions.length){
      const box=el("div","plan-ai-suggestions");
      box.append(el("p","plan-source","CHATGPT ANALYSIS · UNVERIFIED · ATTORNEY REVIEW REQUIRED"));
      for(const suggestion of suggestions){
        const item=el("div","plan-ai-finding");
        item.append(el("p","plan-question",String(suggestion.observation||"AI observation")));
        if(suggestion.evidence){
          item.append(el("p","plan-source","Reported source: "+String(suggestion.evidence).slice(0,500)));
        }
        if(suggestion.implication){
          item.append(el("p","plan-answer",String(suggestion.implication).slice(0,1500)));
        }
        if(suggestion.uncertainty){
          item.append(el("p","plan-source","Uncertainty: "+String(suggestion.uncertainty).slice(0,500)));
        }
        box.append(item);
      }
      detail.append(box);
    }
    root.append(detail);
  }
}
function render(){
  const target=$("records");target.replaceChildren();
  if(!records.length){target.append(el("p","no-records","No invitations yet. Create a private link above to get started."));return;}
  for(const item of records)target.append(makeRecord(item));
}
async function refresh(){
  const [list,plan] = await Promise.all([
    admin("list"),
    planApi("list").catch(e=>{notice("Original answers loaded, but plan integration is unavailable: "+e.message);return null;})
  ]);
  if(!Array.isArray(list))throw new Error("Unexpected discovery response.");
  records=list;planState=plan;render();renderPlan();
}
$("invite").addEventListener("click",async()=>{
  if(busy)return;notice("");busySet(true);
  try{
    const label=$("label").value.trim();
    if(!label||label.length>120)throw new Error("Enter a participant label.");
    const result=await admin("invite",{label});
    if(!/^[A-Za-z0-9_-]{43}$/.test(result.token||""))throw new Error("Invitation was not confirmed.");
    $("link").value=new URL("/discovery.html#"+result.token,location.href).href;
    $("new-link").hidden=false;
    await refresh();
  }catch(e){notice(e.message);}finally{busySet(false);}
});
$("copy").addEventListener("click",async()=>{
  try{await navigator.clipboard.writeText($("link").value);$("copy").textContent="Copied";}catch{ $("link").focus();$("link").select();$("copy").textContent="Select and copy"; }
});
$("refresh").addEventListener("click",async()=>{if(busy)return;busySet(true);notice("");try{await refresh();}catch(e){notice(e.message);}finally{busySet(false);}});
(async()=>{
  try{
    const state=await call("state");
    if(state.state!=="ready"||!state.memberships?.some(m=>m.scope==="live"&&m.role==="attorney")){
      $("state").textContent="Sign in with an authorized live-practice attorney account at the Calibugan portal, complete authenticator verification, then return here.";
      const a=el("a",null,"Open attorney sign-in");a.href="/portal.html#office";$("state").append(document.createTextNode(" "),a);return;
    }
    $("state").hidden=true;$("review").hidden=false;await refresh();
  }catch(e){$("state").textContent="Cannot open private records: "+e.message;}
})();
