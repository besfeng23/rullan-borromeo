import {analyzeOrder,suggestMatter} from "./matter-impact.js";
import {downloadDocument,uploadDocument,documentAvailability} from "./portal-transfer.js";
import {extractOrder} from "./portal-extract.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const date=v=>v?new Intl.DateTimeFormat("en-PH",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Manila"}).format(new Date(v)):"No date";
const time=v=>new Date(v).toLocaleString("en-PH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Manila"});
const option=(id,text)=>'<option value="'+esc(id)+'">'+esc(text)+'</option>';
const link=(href,label)=>'<a href="'+esc(href)+'">'+esc(label)+'</a>';
const input=(label,name,value="",max=150,required=true,type="text")=>'<label>'+esc(label)+'<input type="'+type+'" name="'+name+'" maxlength="'+max+'" value="'+esc(value)+'" '+(required?"required":"")+'></label>';
const area=(label,name,value="",max=1500,required=true)=>'<label>'+esc(label)+'<textarea rows="4" name="'+name+'" maxlength="'+max+'" '+(required?"required":"")+'>'+esc(value)+'</textarea></label>';
const check=label=>'<label class="rv-check"><input type="checkbox" name="verified" required><span>'+esc(label)+'</span></label>';
const submit=label=>'<button class="primary" type="submit">'+esc(label)+'</button><output role="status"></output>';
const warn=x=>'<p class="rv-warning">'+esc(x)+'</p>';
const actions=(id)=>'<nav class="rv-tabs" aria-label="Matter tools">'+link("#matter/"+id,"Matter file")+link("#decisions/"+id,"Changes")+link("#assignments/"+id,"Team & tasks")+link("#preparation/"+id,"Research & drafts")+link("#manage/"+id,"Client releases")+'</nav>';
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await b.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
const unique=()=>crypto.randomUUID();
const fields=form=>Object.fromEntries(new FormData(form));
const row=(to,tag,label,meta)=>'<a class="rv-row" href="'+esc(to)+'"><span class="rv-tag">'+esc(tag)+'</span><span><strong>'+esc(label)+'</strong><small>'+esc(meta)+'</small></span><span aria-hidden="true">→</span></a>';
function bind(form,handler){
 let key=unique(),running=false;
 form.addEventListener("input",()=>{key=unique()});
 form.addEventListener("submit",async ev=>{
   ev.preventDefault(); if(running||!form.isConnected)return;
   const out=form.querySelector("output"),button=ev.submitter||form.querySelector('[type="submit"]');
   const obj=fields(form); running=true;button.disabled=true;out.textContent="Checking the current record…";
   try{
     await handler(obj,key,ev.submitter);
   }catch(error){
     if(form.isConnected)out.textContent=error.status===409?"This record changed or was already saved. Refresh and check its history before trying again.":error.message+" Refresh to confirm the saved record before retrying.";
   }finally{running=false;button.disabled=false;}
 });
}
function statusLine(node){
 const box=node.querySelector(".rv-status");
 const offline=()=>{if(!node.isConnected)return;box.textContent="Connection lost. These records may be incomplete. Reconnect and refresh before acting.";box.classList.add("rv-warning");};
 const online=()=>{if(node.isConnected)box.textContent="Connection restored. Refresh to check the latest saved records.";};
 if(!navigator.onLine)offline();
 const controller=new AbortController();
 window.addEventListener("offline",offline,{signal:controller.signal});
 window.addEventListener("online",online,{signal:controller.signal});
 const observer=new MutationObserver(()=>{if(!node.isConnected){controller.abort();observer.disconnect();}});
 observer.observe(node.parentNode,{childList:true});
}
function evidence(impact){
 return '<article class="rv-impact"><span class="rv-tag">'+esc(impact.kind||impact.type)+'</span><div><h3>'+esc(impact.label)+'</h3>'+(impact.excerpt?'<p class="rv-quote">'+esc(impact.excerpt)+'</p>':'')+'<small>'+esc(impact.reason)+'</small></div></article>';
}
function queueItems(q){
 return q.items.slice(0,200).map(x=>row("#decisions/"+x.case_id+"/"+x.id,x.status==="pending"?"Decision needed":"Follow through",x.file_ref+" · "+x.title,
  (x.prior_date?date(x.prior_date)+" → "+date(x.proposed_date)+" · ":"")+x.remaining+" to check · "+x.locator+" · "+x.passage)).join("")+
  (q.items.length>200?warn("Showing the first 200 items. Open each matter to see its remaining work."):"");
}
export async function deskReview(node,{call,current}){
 node.innerHTML='<div class="rv-band"><a href="#decisions">Changes requiring review →</a><a href="#assignments">Assignments →</a></div><div class="rv-preview" role="status">Checking for changes…</div>';
 try{const [q,t]=await Promise.all([call("review","queue",{}),call("team","list",{})]); if(!current())return;
 node.lastElementChild.innerHTML=link("#decisions",q.items.length+(q.items.length>200?"+":"")+" matter reviews")+ " · "+link("#assignments",t.total+" active assignments")+
   (q.items.length?queueItems({...q,items:q.items.slice(0,2)}):"");
 }catch{if(current())node.lastElementChild.innerHTML=warn("Review or assignment records could not be checked. Refresh before relying on this desk.");}
}
export async function mountReview(root,{route,caseId,part,scope,request,current,refresh,call,notice}){
 const review=(action,payload={})=>call("review",action,payload);
 const team=(action,payload={})=>call("team",action,payload);
 const heading=(title,kicker,extra="")=>'<header class="rv-head"><div><p class="office-kicker">'+esc(kicker)+'</p><h1>'+esc(title)+'</h1></div>'+extra+'</header>';
 const show=html=>{if(!current())return;root.innerHTML='<div class="rv">'+notice+'<div class="rv-status" role="status"></div>'+html+'</div>';statusLine(root.firstElementChild);};
 const go=hash=>{if(!current())return;if(location.hash===hash)return refresh();location.hash=hash;};
 if(!caseId){
   if(route==="assignments"){
     show(heading("Assignments","Practice",link("#decisions","Decisions"))+'<div id="team-here"></div>');
     const {mountTeam}=await import("./portal-team.js");if(current())await mountTeam(root.querySelector("#team-here"),{call:team,caseId:null,refresh});return;
   }
   const [queue,office]=await Promise.all([review("queue"),request("office",{scope})]);if(!current())return;
   const m=queue.measures,matters=office.result.cases.filter(x=>x.stage==="engaged");
   show(heading("What needs a decision?","Matter review",link("#assignments","View assignments"))+
     '<div class="rv-grid"><section><h2>Open reviews</h2><p class="rv-sub">Earliest recorded or proposed date first, then oldest receipt. Checked '+esc(time(queue.asOf))+' Manila.</p>'+
      (queue.items.length?queueItems(queue):'<p class="rv-empty">No saved changes are awaiting review. Incoming email is not monitored here.</p>')+
      '<details class="rv-sheet"><summary>Practice measures</summary><p>'+esc(m.received)+' proposals over '+esc(m.days)+' filing days · '+esc(m.approved)+' approved, including '+esc(m.corrected)+' corrected · '+esc(m.rejected)+' rejected.</p><p>'+(m.medianMinutes==null?'No completed approvals yet.':'Median proposal-to-approval interval of '+esc(m.medianMinutes)+' minutes.')+'</p><small>Recorded in this workspace. This includes waiting time and excludes time before a proposal is saved.</small></details></section>'+
      '<section class="rv-sheet"><h2>Review a new order</h2><p class="rv-sub">Enter the file reference from the order or choose an active matter. Confirm the match before uploading.</p>'+
      '<form id="rv-match">'+input("File reference or heading","reference","",300,false)+'<p role="status"></p><label>Active matter<select required name="matter">'+option("","Choose a matter")+matters.map(x=>option(x.id,x.file_ref+" · "+x.title)).join("")+'</select></label>'+
      ((office.result.case_count>office.result.cases.length)?warn("Only recently loaded matters are listed. Search Matters for older records."):"")+
      check("I checked the matter and parties against the order.")+submit("Open matter review")+'</form>'+link("#matters","Search all matters")+'</section></div>');
   const f=root.querySelector("#rv-match");f.elements.reference.oninput=()=>{
    const hit=suggestMatter(f.elements.reference.value,matters);f.elements.matter.value=hit.caseId||"";f.elements.verified.checked=false;f.querySelector('p').textContent=hit.reason;};
   f.elements.matter.onchange=()=>{f.elements.verified.checked=false;};
   bind(f,p=>go("#decisions/"+p.matter+"/new"));return;
 }
 const packet=await review("detail",{caseId,...(part&&part!=="new"?{focus:part}:{})});if(!current())return;
 const d=packet.detail,c=d.cases[0];if(!c||c.id!==caseId)throw Error("This matter is unavailable.");
 const base="#decisions/"+caseId;
 const shell=title=>heading(title,c.file_ref+" · "+c.title,link("#decisions","All decisions"))+actions(caseId);
 const fileName=id=>d.files.find(x=>x.id===id)?.name||"Stored original";
 const active=c.stage==="engaged";
 const controls=()=>packet.incomplete?warn("The matter exceeds the review limit. A complete comparison is unavailable. Inspect the original records."):"";
 const missing=(packet.changeCount>packet.changes.length||packet.findings.length>500)?warn("This is a partial history. Some records exceed the review display limit."):"";
 if(route==="assignments"){
   show(shell("Team & assignments")+'<div id="team-here"></div>');const {mountTeam}=await import("./portal-team.js");
   if(current())await mountTeam(root.querySelector("#team-here"),{call:team,caseId,refresh});return;
 }
 if(route==="preparation"){
   show(shell("Research & drafts")+'<div id="research-here"></div>');const {mountResearch}=await import("./portal-research.js");
   if(current())await mountResearch(root.querySelector("#research-here"),{caseId,detail:d,call:(op,b)=>call("research",op,b),refresh,
    saveDraft:async({title,body,id})=>(await request("office.action",{scope,action:"entry.add",payload:{id:id||unique(),caseId,kind:"draft",title,body}})).result});return;
 }
 const dates=d.work.filter(x=>x.kind!=="task"&&["confirmed","proposed"].includes(x.state));
 const dateOptions=dates.map(w=>option(w.id,date(w.due)+" · "+w.label)).join("");
 const findings=id=>packet.findings.filter(r=>r.change_id===id);
 if(!part){
  const targets=[["brief",c.id,"Matter brief"],...d.entries.filter(x=>["draft","note"].includes(x.kind)).map(x=>[x.kind,x.id,x.title]),
   ...d.work.filter(x=>x.kind==="task"&&x.state!=="done").map(x=>["task",x.id,x.label]),...packet.releases.map(x=>["release",x.id,x.title])];
  show(shell("Matter changes")+controls()+missing+'<div class="rv-grid"><section><div class="rv-band"><h2>Review history</h2>'+(active?link(base+"/new","Review new order →"):"")+'</div>'+
    (packet.changes.map(x=>row(base+"/"+x.id,x.status,fileName(x.file_id)+" · "+x.locator,time(x.created_at)+" · "+findings(x.id).filter(r=>!r.resolved_at).length+" open checks")).join("")||'<p class="rv-empty">No changes have been submitted for this matter.</p>')+
    '</section><section class="rv-sheet"><h2>Work that depends on a date</h2><p class="rv-sub">Link records even when their wording omits the date. They will return for review if it changes.</p>'+
    (active&&dates.length?'<form id="rv-link"><label>Docket date<select name="workId" required>'+dateOptions+'</select></label><label>Depends on this date<select name="target" required>'+targets.map(([k,id,l])=>option(k+"/"+id,k+" · "+l)).join("")+'</select></label>'+submit("Link records")+'</form>':'<p>Add a docket date to start linking work.</p>')+
    packet.links.map((l,i)=>'<div class="rv-dep"><span>'+esc(d.work.find(x=>x.id===l.workId)?.label)+' → '+esc(targets.find(t=>t[1]===l.id)?.[2]||l.type)+'</span>'+(active?'<button type="button" data-unlink="'+i+'">Unlink</button>':'')+'</div>').join("")+'</section></div>');
  const f=root.querySelector("#rv-link");
  if(f)bind(f,async(p,key)=>{const [type,target]=p.target.split("/");await review("link",{caseId,workId:p.workId,type,target,requestId:key,confirmed:true});await refresh();});
  root.querySelectorAll("[data-unlink]").forEach(btn=>btn.onclick=async()=>{const l=packet.links[Number(btn.dataset.unlink)];btn.disabled=true;try{await review("unlink",{caseId,workId:l.workId,type:l.type,target:l.id,requestId:unique(),confirmed:true});await refresh();}catch(err){btn.textContent="Refresh to verify";}});
  return;
 }
 async function original(id){
  const {result}=await request("office.file",{scope,id});
  const {blob}=await downloadDocument({descriptor:result,scope,id,op:"office.file.part",request,shouldCancel:()=>!current()});
  if(!current()||await digest(blob)!==packet.fileHashes[id])throw Error("The file could not be verified.");
  return blob;
 }
 if(part==="new"){
  if(!active||packet.incomplete){show(shell("Order review")+controls()+warn("This matter is not available for a new review."));return;}
  show(shell("Review a new order")+'<div class="rv-grid"><section><div class="rv-sheet"><h2>Original evidence</h2>'+
    '<details id="rv-upload" '+(!d.files.length?"open":"")+'><summary>Add an original to this matter</summary><form id="original-form"><label>PDF, JPEG or PNG · up to 25 MiB<input type="file" name="original" required accept=".pdf,.jpeg,.jpg,.png"></label>'+
    check("This original belongs to "+c.file_ref+" · "+c.title+".")+submit("Preserve original")+'</form></details>'+
    '<form id="change-form"><label>Saved original<select name="fileId" required>'+option("","Choose an original")+d.files.map(x=>option(x.id,x.name+" · "+documentAvailability(x).label)).join("")+'</select></label>'+
    '<div class="rv-line"><button type="button" class="secondary" id="read-order" disabled>Read PDF</button><span id="read-state" role="status"></span></div>'+
    input("Page and paragraph","locator")+area("Supporting passage","passage","",3000)+'<button type="button" id="rv-analyze" class="secondary">Check passage</button>'+
    '<label>Existing docket item<select name="workId">'+option("","Brief change only")+dateOptions+'</select></label>'+input("Proposed replacement date","newDate","",10,false,"date")+
    area("Proposed matter brief","summary",c.summary,4000)+area("Uncertainty or missing evidence","uncertainty","",500,false)+
    check("I checked the passage, selected matter and potential effects. This is a proposal only.")+submit("Save for review")+'</form></div></section>'+
    '<aside class="rv-aside"><p class="rv-tag">Current record</p><p class="rv-brief">'+esc(c.summary)+'</p><h2>What may need review</h2><div id="rv-effects" aria-live="polite"></div></aside></div>');
  const f=root.querySelector("#change-form"),a=f.elements,read=root.querySelector("#read-order"),hint=root.querySelector("#read-state");
  let warnings=[],lastRead=0;
  function compare(detect=false){
    const args={...packet,text:a.passage.value,...(!detect?{selectedWorkId:a.workId.value,newDate:a.newDate.value}: {})};
    const r=analyzeOrder(args);
    if(detect){a.verified.checked=false;a.workId.value=r.selectedWorkId||"";a.newDate.value=r.selectedWorkId?r.proposedDate||"":"";}
    root.querySelector("#rv-effects").innerHTML=(!a.passage.value?warnings.map(warn).join('')+'<p class="rv-sub">Enter a passage to compare it with this matter.</p>':
      [...warnings,...r.warnings].map(warn).join("")+r.impacts.map(evidence).join("")+
      '<p class="rv-sub">Checks cover date references and linked records. Read the complete file for other consequences. No legal deadline has been calculated.</p>');
  }
  a.fileId.onchange=()=>{
   ++lastRead;warnings=[];a.passage.value="";a.locator.value="";a.newDate.value="";a.workId.value="";a.verified.checked=false;
   const id=a.fileId.value,chosen=d.files.find(x=>x.id===id);
   read.disabled=!packet.cleanFiles.includes(id)||chosen?.mime!=="application/pdf";
   hint.textContent=!id?"":!packet.fileHashes[id]?"Unavailable. Refresh after the security check.":read.disabled?"Automatic reading requires a currently scanned PDF. Transcribe only from a verified original.":"Ready for private on-device reading.";compare();
  };
  read.onclick=async()=>{
    const ticket=++lastRead;read.disabled=true;hint.textContent="Reading the verified PDF…";
    try{
      const extracted=await extractOrder(await original(a.fileId.value));if(ticket!==lastRead||!current())return;
      const r=analyzeOrder({...packet,text:extracted.text});warnings=[...new Set([...extracted.warnings,...r.warnings])];a.verified.checked=false;a.workId.value=r.selectedWorkId||"";a.newDate.value=r.selectedWorkId?r.proposedDate||"":"";
      a.passage.value=r.passage||"";const page=extracted.pages.find(p=>r.passage&&p.text.includes(r.passage));
      a.locator.value=page?"Page "+page.number:"";hint.textContent="Verify the passage and page against the original.";compare();
    }catch{if(ticket===lastRead){hint.textContent="Reading failed. Check the original and transcribe the passage.";warnings=["Automatic extraction was incomplete."];compare();}}
    finally{if(ticket===lastRead)read.disabled=false;}
  };
  root.querySelector("#rv-analyze").onclick=()=>compare(true);
  for(const control of [a.workId,a.newDate,a.passage,a.summary,a.uncertainty,a.locator])control.addEventListener("input",()=>{a.verified.checked=false;compare();});compare();
  bind(root.querySelector("#original-form"),async(p,id)=>{
    if(p.original.size>25*1024*1024||!p.original.size)throw Error("Choose a non-empty original up to 25 MiB.");
    const hash=await digest(p.original),existing=Object.keys(packet.fileHashes).find(x=>packet.fileHashes[x]===hash);
    if(existing){a.fileId.value=existing;a.fileId.onchange();root.querySelector("#original-form output").textContent="Already on file. The matching original is selected.";return;}
    await uploadDocument({file:p.original,id,caseId,scope,request,shouldCancel:()=>!current(),onProgress:x=>{if(current())root.querySelector("#original-form output").textContent=x.phase;}});
    await refresh();
  });
  bind(f,async(p,id)=>{
    if(!packet.fileHashes[p.fileId])throw Error("A verified saved original is required.");
    if(Boolean(p.workId)!==Boolean(p.newDate))throw Error("Select both the docket item and its replacement date, or leave both blank.");
    const x=await review("propose",{...p,caseId,requestId:id,confirmed:true,fileHash:packet.fileHashes[p.fileId],frame:packet.frame,
     uncertainty:[p.uncertainty,...warnings].filter(Boolean).join(" ").slice(0,1000)});
    go(base+"/"+x.id);
  });return;
 }
 const x=packet.changes.find(v=>v.id===part);if(!x){show(shell("Review unavailable")+missing+link(base,"Open review history"));return;}
 const list=findings(x.id),pending=x.status==="pending",stale=pending&&x.frame!==packet.frame;
 const t=await team("detail",{caseId});if(!current())return;
 const assigned=t.tasks.find(task=>task.id===x.task_id);
 const decision=pending&&active?
  '<section class="rv-sheet"><h2>Decision by counsel</h2>'+
    (stale?warn("Records changed after the proposal. Reject this version and compare the original again before approving."):"")+
    '<form id="decision-form">'+(!stale?area("Approved matter brief","summary",x.proposed_summary,4000)+
    (x.work_id?input("Confirmed replacement date","newDate",x.proposed_date,10,true,"date"):"")+
    input("Next action","task","",500)+'<label>Responsible person<select name="assignee">'+option(packet.ownerId,"Me · matter owner")+t.members.filter(m=>m.available).map(m=>option(m.id,m.name+" · "+m.role)).join("")+'</select></label>'+
    input("Follow-up date, if known","due","",10,false,"date"):"")+area("Reason for this decision","reason")+
    check("I verified the original and take responsibility for this decision.")+
    '<p class="rv-sub">Approval updates the brief and any selected date, withdraws the earlier linked date release and assigns the next action. No new client update is sent.</p>'+
    (!stale?submit("Approve and assign"):'<output role="status"></output>')+
    '<button type="submit" name="reject" formnovalidate class="secondary">Reject proposal</button></form></section>':
    '<section class="rv-sheet"><h2>'+esc(x.status==="rejected"?"Proposal rejected":"Decision recorded")+'</h2><p>'+esc(x.rationale)+'</p><p class="rv-sub">'+esc(time(x.decided_at))+' · Manila</p>'+
    (x.accepted_summary?'<h3>Approved brief</h3><p>'+esc(x.accepted_summary)+'</p>':"")+
    (assigned?'<h3>Next action</h3><p>'+esc(assigned.label)+'</p><small>'+esc(assigned.assigneeName+" · "+assigned.state)+'</small>':"")+
    (x.task_id?link("#assignments/"+caseId,"Check follow-through"):"")+'</section>';
 const releaseAllowed=x.accepted_date&&active&&c.recipient_id&&d.work.some(y=>y.id===x.work_id&&y.state==="confirmed"&&y.due===x.accepted_date);
 const client=releaseAllowed?'<details class="rv-sheet"><summary>Prepare a client update</summary><form id="rv-release">'+
   '<p>Recipient · '+esc(d.recipients.find(y=>y.id===c.recipient_id)?.name||"Bound client")+'</p><p>Confirmed date · '+esc(date(x.accepted_date))+'</p>'+
   area("Exact text for the client","body","The date on your matter has changed. The confirmed date is "+date(x.accepted_date)+".",1500)+
   check("I approve this text and date for this recipient.")+submit("Release to client portal")+'</form></details>':"";
 show(shell("Review the change")+'<nav class="rv-jump" aria-label="Review sections"><a href="#effects" data-review-jump="effects">'+list.filter(f=>!f.resolved_at).length+' open checks ↓</a><a href="#decision" data-review-jump="decision">'+(pending?"Go to decision":"Recorded decision")+' ↓</a></nav>'+missing+'<div class="rv-grid"><div><section class="rv-source"><p class="rv-tag">'+esc(x.status+" · version "+x.version)+'</p>'+
    '<h2>'+esc(fileName(x.file_id))+'</h2><p>'+esc(x.locator)+'</p><blockquote>'+esc(x.passage)+'</blockquote><small>Passage submitted for review. Check the wording against the original.</small>'+
    '<button type="button" class="secondary" data-op="office-download" data-id="'+esc(x.file_id)+'">Download original</button>'+
    (x.uncertainty?warn(x.uncertainty):"")+
    (x.work_id?'<div class="rv-dates"><div><small>Earlier date</small><strong>'+esc(date(x.prior_date))+'</strong></div><div><small>Proposed</small><strong>'+esc(date(x.proposed_date))+'</strong></div>'+(x.accepted_date?'<div><small>Confirmed</small><strong>'+esc(date(x.accepted_date))+'</strong></div>':"")+'</div>':"")+
    '<details><summary>Earlier brief and proposal</summary><h3>Earlier brief</h3><p>'+esc(x.previous_summary)+'</p><h3>Proposed brief</h3><p>'+esc(x.proposed_summary)+'</p></details></section>'+
    '<section class="rv-sheet" tabindex="-1" id="effects"><h2>Work to check · '+list.filter(f=>!f.resolved_at).length+' open</h2>'+
    (list.map(f=>evidence(f)+(f.resolved_at?'<p class="rv-done">Reviewed · '+esc(f.resolution)+'</p>':pending||!active?"":'<details><summary>Record follow-through</summary><form data-finding="'+esc(f.id)+'">'+
    (["draft","note"].includes(f.kind)?area("New version, if needed","replacement","",10000,false):"")+
    (f.kind==="release"?link("#manage/"+caseId,"Review or revoke the previous release"):"")+
    area("What was checked or changed?","reason")+check("I checked this item against the decision.")+submit("Complete check")+'</form></details>')).join("")||'<p>No linked items or date references were identified. Check for other effects.</p>')+
    '</section></div><div id="decision" tabindex="-1">'+decision+client+'</div></div>');
 for(const jump of root.querySelectorAll("[data-review-jump]"))jump.onclick=ev=>{ev.preventDefault();const target=root.querySelector("#"+jump.dataset.reviewJump);target.focus({preventScroll:true});target.scrollIntoView({block:"start"});};
 const form=root.querySelector("#decision-form");
 if(form)form.oninput=ev=>{if(ev.target.name!=="verified")form.elements.verified.checked=false;};
 if(form)bind(form,async(p,requestId,btn)=>{
   if(!p.verified||!p.reason?.trim())throw Error("Check the evidence and record the reason.");
   const rejecting=btn?.name==="reject";
   await review("decide",{...p,caseId,requestId,confirmed:true,decision:rejecting?"reject":"approve",changeId:x.id,version:x.version});await refresh();
 });
 root.querySelectorAll("[data-finding]").forEach(f=>bind(f,async(p,requestId)=>{
  await review("resolve",{...p,caseId,requestId,confirmed:true,changeId:x.id,version:x.version,findingId:f.dataset.finding});await refresh();
 }));
 const release=root.querySelector("#rv-release");
 if(release)release.elements.body.oninput=()=>{release.elements.verified.checked=false;};
 if(release)bind(release,async(p,requestId)=>{
   await review("publish",{caseId,recipient:c.recipient_id,body:p.body,confirmed:true,requestId,expectedDate:x.accepted_date,changeId:x.id});
   release.innerHTML='<p role="status">Released to the approved recipient.</p>';
 });
}
