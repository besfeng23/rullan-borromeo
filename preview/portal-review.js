import {mountAssistedComparison} from "./portal-assisted-analysis.js";
import {analyzeOrder,suggestMatter} from "./matter-impact.js";
import {downloadDocument,uploadDocument,documentAvailability} from "./portal-transfer.js";
import {extractOrder,mountPageCheck} from "./portal-extract.js";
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
function markEdited(form){
 form.dataset.unsaved="true";
 if(form.querySelector("[data-save-state]"))form.querySelector("[data-save-state]").textContent="Unsaved changes · Keep this page open until the record is confirmed.";
}
function bind(form,handler){
 let key=unique(),running=false;
 const guard=form.matches("#change-form,#decision-form,#rv-release,[data-finding]");
 if(guard){
   const hint=document.createElement("small");hint.dataset.saveState="";
   hint.textContent="Changes are private until you save. This form does not autosave.";
   form.prepend(hint);
 }
 form.addEventListener("input",ev=>{
   if(ev.target.name!=="verified"){key=unique();if(form.elements.verified)form.elements.verified.checked=false;}
   if(guard&&ev.target.name!=="verified"){
     markEdited(form);
   }
 });
 form.addEventListener("submit",async ev=>{
   ev.preventDefault();if(running||!form.isConnected)return;
   const other=form.closest(".rv")?.querySelectorAll('form[data-unsaved="true"]');
   if([...other||[]].some(el=>el!==form)&&!window.confirm("Saving will reload this page and discard edits in the other form. Continue?"))return;
   const out=form.querySelector("output"),obj=fields(form);
   const locked=[...form.elements].filter(el=>!el.disabled&&!el.matches("output"));
   running=true;
   locked.forEach(el=>{el.disabled=true});
   form.setAttribute("aria-busy","true");out.textContent="Checking the current record…";
   try{
     await handler(obj,key,ev.submitter);
     form.removeAttribute("data-unsaved");
     if(form.querySelector("[data-save-state]"))form.querySelector("[data-save-state]").textContent="Saved.";
   }catch(error){
     if(form.isConnected){
       out.textContent=error.status===409?"This record changed or was already saved. Refresh and check its history before trying again.":error.message+(error.status===400?"":" Check the saved record before retrying.");
       out.tabIndex=-1;out.focus();
     }
   }finally{running=false;form.removeAttribute("aria-busy");locked.forEach(el=>{el.disabled=false});}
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
 const kind=impact.kind||impact.type;
 const connection=({explicit:"Direct link",inferred:"Inferred connection",uncertain:"Needs confirmation"})[impact.connection]||"Check connection";
 return '<article class="rv-impact"><span class="rv-tag">'+esc(kind)+'</span><div><h3>'+esc(impact.label)+'</h3>'+
   '<span class="rv-basis">'+esc(connection)+'</span>'+
   (impact.excerpt?'<p class="rv-quote"><strong>On file</strong> '+esc(impact.excerpt)+'</p>':'')+
   (impact.source?'<p class="rv-quote"><strong>In the order</strong> '+esc(impact.source)+'</p>':'')+
   '<small class="rv-reason">'+esc(impact.reason)+'</small></div></article>';
}
// Never convert a whole-document abstention into a confident result by
// analysing only the first sentence found in a multi-direction order.
export function suggestCheckedPassage(packet, extracted){
 const r=analyzeOrder({...packet,text:extracted.text,extractionIncomplete:extracted.warnings.length>0});
 const warnings=[...new Set([...extracted.warnings,...r.warnings])];
 const withheld={warnings,passage:"",page:null,workId:"",date:""};
 const pages=extracted.pages.filter(p=>r.passage&&p.text.includes(r.passage));
 if(packet.incomplete||extracted.warnings.length||pages.length!==1||r.directions.length!==1||r.directions[0].certainty!=="explicit")return withheld;
 const passage=r.passage, local=analyzeOrder({...packet,text:passage});
 if(local.directions.length!==1||local.directions[0].kind!==r.directions[0].kind||
    local.selectedWorkId!==r.selectedWorkId||local.proposedDate!==r.proposedDate)return withheld;
 if(r.directions[0].kind==="date"&&(!r.selectedWorkId||!r.proposedDate||r.warnings.length))return withheld;
 return {warnings,passage,page:pages[0].number,workId:r.selectedWorkId||"",date:r.selectedWorkId?r.proposedDate||"":""};
}
function proposedDirections(result){
 const items=result.directions||[];
 if(!items.length)return "";
 return '<section class="rv-proposals"><h3>Directions to verify</h3>'+items.map(item=>
  '<div><p class="rv-tag">'+esc(item.kind)+' · '+(item.certainty==="explicit"?"In the passage":"Uncertain")+'</p>'+
  '<blockquote>'+esc(item.passage)+'</blockquote>'+
  (item.prior||item.proposed?'<p>'+[item.prior,item.proposed].filter(Boolean).map(esc).join(" → ")+'</p>':"")+
  '<small>'+esc(item.review)+'</small></div>').join("")+'</section>';
}
const channelNames={upload:"Office upload",email:"Email",hand:"Hand delivery",other:"Other source"};
function originDetails(x,base){
 const previous=x.supersedes?link(base+"/"+x.supersedes,"View earlier decision"):"";
 return '<p class="rv-sub">'+esc([channelNames[x.source_channel],x.source_version,x.received_on?"Recorded receipt "+date(x.received_on):""].filter(Boolean).join(" · "))+'</p>'+
  (x.received_on?'<small>Office receipt only. Service has to be checked separately.</small>':"")+
  (previous?'<p>'+previous+'</p>':"")+
  (x.superseded_by?'<p class="rv-warning">Replaced by a later decision. '+link(base+"/"+x.superseded_by,"Open that decision")+'</p>':"")+
  ((x.deferrals||[]).length?'<section class="rv-paused"><h3>Deferred by counsel</h3>'+x.deferrals.map(h=>'<p>'+esc(h.reason)+'</p><small>'+esc(time(h.at))+' · Manila</small>').join("")+'</section>':"");
}
function queueItems(q){
 return q.items.slice(0,200).map(x=>row("#decisions/"+x.case_id+"/"+x.id,x.status==="pending"?(x.deferred_at?"Deferred":"Decision needed"):"Follow through",x.file_ref+" · "+x.title,
  (x.prior_date?date(x.prior_date)+" → "+date(x.proposed_date)+" · ":"")+(x.deferred_reason?"Deferred · "+x.deferred_reason+" · ":"")+x.remaining+" to check · "+x.locator+" · "+x.passage)).join("")+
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
 const review=(action,payload={},signal)=>call("review",action,payload,signal);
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
    const hit=office.result.case_count>office.result.cases.length?{reason:"Partial list. Check the file reference and select the correct matter."}:suggestMatter(f.elements.reference.value,matters);f.elements.matter.value=hit.caseId||"";f.elements.verified.checked=false;f.querySelector('p').textContent=hit.reason;};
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
   if(current())await mountResearch(root.querySelector("#research-here"),{caseId,detail:d,frame:packet.frame,incomplete:packet.incomplete,current,assist:scope==="review"?(payload,signal)=>review("assist",payload,signal):undefined,call:(op,b,signal)=>call("research",op,b,signal),refresh,
    saveDraft:async({title,body,id})=>(await request("office.action",{scope,action:"entry.add",payload:{id:id||unique(),caseId,kind:"draft",title,body}})).result});return;
 }
 const dates=d.work.filter(x=>x.kind!=="task"&&["confirmed","proposed"].includes(x.state));
 const dateOptions=dates.map(w=>option(w.id,date(w.due)+" · "+w.label)).join("");
 const findings=id=>packet.findings.filter(r=>r.change_id===id);
 if(!part){
  const targets=[["brief",c.id,"Matter brief"],...d.entries.filter(x=>["draft","note"].includes(x.kind)).map(x=>[x.kind,x.id,x.title]),
   ...d.work.filter(x=>x.kind==="task"&&x.state!=="done").map(x=>["task",x.id,x.label]),...packet.releases.map(x=>["release",x.id,x.title])];
  show(shell("Matter changes")+controls()+missing+'<div class="rv-grid"><section><div class="rv-band"><h2>Review history</h2>'+(active?link(base+"/new","Review new order →"):"")+'</div>'+
    (packet.changes.map(x=>row(base+"/"+x.id,x.superseded_by?"Replaced":x.status==="pending"&&x.deferrals?.length?"Deferred":x.status,fileName(x.file_id)+" · "+x.locator,time(x.created_at)+" · "+findings(x.id).filter(r=>!r.resolved_at).length+" open checks")).join("")||'<p class="rv-empty">No changes have been submitted for this matter.</p>')+
    '</section><section class="rv-sheet"><h2>Work that depends on a date</h2><p class="rv-sub">Link records even when their wording omits the date. They will return for review if it changes.</p>'+
    (active&&dates.length?'<form id="rv-link"><label>Docket date<select name="workId" required>'+dateOptions+'</select></label><label>Depends on this date<select name="target" required>'+targets.map(([k,id,l])=>option(k+"/"+id,k+" · "+l)).join("")+'</select></label>'+submit("Link records")+'</form>':'<p>Add a docket date to start linking work.</p>')+
    packet.links.map((l,i)=>'<div class="rv-dep"><span>'+esc(d.work.find(x=>x.id===l.workId)?.label)+' → '+esc(targets.find(t=>t[1]===l.id)?.[2]||l.type)+'</span>'+(active?'<button type="button" data-unlink="'+i+'">Unlink</button>':'')+'</div>').join("")+'</section></div>');
  const f=root.querySelector("#rv-link");
  if(f)bind(f,async(p,key)=>{const [type,target]=p.target.split("/");await review("link",{caseId,workId:p.workId,type,target,requestId:key,confirmed:true});await refresh();});
  root.querySelectorAll("[data-unlink]").forEach(btn=>btn.onclick=async()=>{const l=packet.links[Number(btn.dataset.unlink)];btn.disabled=true;try{await review("unlink",{caseId,workId:l.workId,type:l.type,target:l.id,requestId:unique(),confirmed:true});await refresh();}catch(err){btn.textContent="Refresh to verify";}});
  return;
 }
 async function original(id,signal){
  const {result}=await request("office.file",{scope,id},signal);
  const {blob}=await downloadDocument({descriptor:result,scope,id,op:"office.file.part",request:(op,args)=>request(op,args,signal),shouldCancel:()=>!current()||signal?.aborted});
  if(!current()||await digest(blob)!==packet.fileHashes[id])throw Error("The file could not be verified.");
  return blob;
 }
 if(part==="new"){
  if(!active||packet.incomplete){show(shell("Order review")+controls()+warn("This matter is not available for a new review."));return;}
  const earlier=packet.changes.filter(row=>["accepted","approved","corrected"].includes(row.status)&&!row.superseded_by);
  const options=earlier.map(r=>option(r.id,fileName(r.file_id)+" · "+r.locator+" · "+time(r.decided_at))).join("");
  const selectedOriginal=location.hash.split("/")[3]||"";
  show(shell("Review a new order")+'<div class="rv-grid"><section><div class="rv-sheet"><h2>Original evidence</h2>'+
    '<details id="rv-upload" '+(!d.files.length?"open":"")+'><summary>Add an original to this matter</summary><form id="original-form"><label>PDF, JPEG or PNG · up to 25 MiB<input type="file" name="original" required accept=".pdf,.jpeg,.jpg,.png"></label>'+
    check("This original belongs to "+c.file_ref+" · "+c.title+".")+submit("Preserve original")+'</form></details>'+
    '<form id="change-form"><label>Saved original<select name="fileId" required>'+option("","Choose an original")+d.files.map(x=>option(x.id,x.name+" · "+documentAvailability(x).label)).join("")+'</select></label>'+
    '<div class="rv-line"><button type="button" class="secondary" id="read-order" disabled>Read PDF</button><span id="read-state" role="status"></span></div>'+
    '<div id="page-check"></div>'+
    '<details class="rv-origin"><summary>Source, receipt and amendments</summary>'+
    '<label>How it arrived<select name="sourceChannel">'+Object.entries(channelNames).map(([key,label])=>option(key,label)).join("")+'</select></label>'+
    input("Received by the office, if known","receivedOn","",10,false,"date")+
    '<small>Receipt is for tracking only. Check service separately before relying on a date.</small>'+
    input("Version or reference, if shown","sourceVersion","",120,false)+
    '<label>Earlier decision this replaces<select name="supersedes">'+option("","No earlier decision selected")+options+'</select></label>'+
    (missing?warn("Only recent decisions are listed. Check older history before recording an amendment."):"")+
    '<p id="rv-prior" class="rv-sub"></p></details>'+
    input("Page and paragraph","locator")+area("Supporting passage","passage","",3000)+'<button type="button" id="rv-analyze" class="secondary">Check passage</button>'+
    (scope==="review"?'<section id="rv-assist" aria-labelledby="rv-assist-heading"></section>':"")+
    '<label>Existing docket item<select name="workId">'+option("","Brief change only")+dateOptions+'</select></label>'+input("Proposed replacement date","newDate","",10,false,"date")+
    '<button type="button" class="text-button" id="rv-insert">Add passage to brief</button>'+
    area("Proposed matter brief","summary",c.summary,4000)+area("Uncertainty or missing evidence","uncertainty","",500,false)+
    '<a href="#rv-effects" id="rv-before">Check affected work before saving ↓</a>'+
    check("I compared the passage with the original and checked the matter and potential effects. This is a proposal only.")+submit("Save for review")+'</form></div></section>'+
    '<aside class="rv-aside"><p class="rv-tag">Current record</p><p class="rv-brief">'+esc(c.summary)+'</p><h2>What may need review</h2><div id="rv-effects" tabindex="-1"></div></aside></div>');
  const f=root.querySelector("#change-form"),a=f.elements,read=root.querySelector("#read-order"),hint=root.querySelector("#read-state");
  let warnings=[],lastRead=0,reading=null,checkedFile="",oldFile="",selectedText="",manual=true;
  const pageCheck=root.querySelector("#page-check");
  const assistance=scope==="review"&&mountAssistedComparison(root.querySelector("#rv-assist"),{form:f,packet,caseId,current,review});
  const observer=new MutationObserver(()=>{if(!f.isConnected){reading?.abort();if(assistance)assistance.reset();observer.disconnect();}});
  observer.observe(document.getElementById("portal-content")||document.body,{subtree:true,childList:true});
  root.querySelector("#rv-before").onclick=e=>{e.preventDefault();root.querySelector("#rv-effects").focus();};
  root.querySelector("#rv-insert").onclick=()=>{
   const note=a.passage.value.trim(),text=a.summary.value.trim();
   if(!note||text.includes(note)||text.length+note.length+4>4000){hint.textContent="Use a new passage that fits in the brief.";a.passage.focus();return;}
   a.summary.value=[text,"“"+note+"”"].filter(Boolean).join("\n\n");
   a.summary.dispatchEvent(new Event("input",{bubbles:true}));a.summary.focus();
  };
  a.supersedes.onchange=()=>{
   const prior=earlier.find(r=>r.id===a.supersedes.value);
   root.querySelector("#rv-prior").textContent=prior?"Prior decision · "+prior.accepted_summary:"";
   if(prior?.work_id)a.workId.value=prior.work_id;
   a.verified.checked=false;compare();
  };
  function compare(detect=false){
    const args={...packet,text:a.passage.value,...(!detect?{selectedWorkId:a.workId.value,newDate:a.newDate.value}: {})};
    const r=analyzeOrder(args);
    if(detect){a.verified.checked=false;a.workId.value=r.selectedWorkId||"";a.newDate.value=r.selectedWorkId?r.proposedDate||"":"";}
    root.querySelector("#rv-effects").innerHTML=(!a.passage.value?warnings.map(warn).join('')+'<p class="rv-sub">Enter a passage to compare it with this matter.</p>':
      [...new Set([...warnings,...r.warnings])].map(warn).join("")+proposedDirections(r)+
      '<p class="rv-count">'+r.impacts.length+' item'+(r.impacts.length===1?"":"s")+' to check</p>'+
      (r.impacts.map(evidence).join("")||warn("No clear match in the loaded records. Check the file for indirect effects."))+
      '<p class="rv-sub">Only supported wording, dates and saved links are checked. Verify possible connections against the complete file. No legal deadline was calculated.</p>');
  }
  function selectOriginal(){
   if(assistance)assistance.invalidate();
   reading?.abort();pageCheck.replaceChildren();++lastRead;checkedFile="";manual=true;selectedText="";warnings=[];
   a.passage.value="";a.locator.value="";a.newDate.value="";a.workId.value="";a.verified.checked=false;
   const id=a.fileId.value,chosen=d.files.find(x=>x.id===id);oldFile=id;
   read.disabled=!packet.cleanFiles.includes(id)||chosen?.mime!=="application/pdf";
   hint.textContent=!id?"":!packet.fileHashes[id]?"Unavailable. Refresh after the security check.":read.disabled?"Automatic reading requires a currently scanned PDF. Transcribe only from a verified original.":"Ready for private on-device reading.";compare();
  }
  a.fileId.onchange=()=>{
   if(oldFile&&oldFile!==a.fileId.value&&(a.passage.value||a.locator.value||a.summary.value!==c.summary||a.uncertainty.value||a.sourceVersion.value||a.receivedOn.value||a.supersedes.value)){
     if(!window.confirm("Changing originals clears the proposed changes and source details. Continue?")){a.fileId.value=oldFile;return;}
     const selected=a.fileId.value;f.reset();a.fileId.value=selected;root.querySelector("#rv-prior").textContent="";
   }selectOriginal();
  };
  if(selectedOriginal&&d.files.some(x=>x.id===selectedOriginal)){a.fileId.value=selectedOriginal;selectOriginal();}
  read.onclick=async()=>{
    if((a.passage.value||a.locator.value)&&!window.confirm("Read this original again and replace the passage and page?"))return;
    if(assistance)assistance.invalidate();
    reading?.abort();pageCheck.replaceChildren();
    const ctrl=reading=new AbortController(),id=a.fileId.value,ticket=++lastRead;
    const isCurrent=()=>ticket===lastRead&&current()&&!ctrl.signal.aborted&&f.isConnected&&a.fileId.value===id;
    const authorize=async()=>{
      if(!isCurrent())return false;
      const fresh=await review("detail",{caseId},ctrl.signal);
      return isCurrent()&&!fresh.incomplete&&fresh.frame===packet.frame&&fresh.cleanFiles.includes(id)&&fresh.fileHashes[id]===packet.fileHashes[id];
    };
    const unavailable=()=>{if(!isCurrent())return;f.reset();root.querySelector("#rv-prior").textContent="";selectOriginal();hint.textContent="The original or your access changed. Refresh the matter and verify the current file.";read.disabled=true;};
    read.disabled=true;hint.textContent="Reading the verified PDF…";
    try{
      const blob=await original(id,ctrl.signal);if(!isCurrent())return;
      const extracted=await extractOrder(blob,{signal:ctrl.signal});if(!isCurrent())return;
      if(!await authorize())return unavailable();
      checkedFile=id;
      const suggested=suggestCheckedPassage(packet,extracted);
      warnings=suggested.warnings;a.verified.checked=false;
      a.passage.value=suggested.passage;a.locator.value=suggested.page?"Page "+suggested.page:"";
      a.workId.value=suggested.workId;a.newDate.value=suggested.date;
      selectedText=a.passage.value;manual=!selectedText;
      hint.textContent=selectedText?"Compare the passage with the original page. Check each direction separately.":"No single passage was selected. Choose Show page, then select checked text, read a scan or transcribe the passage.";
      a.passage.dispatchEvent(new Event("input",{bubbles:true}));compare();
      await mountPageCheck(pageCheck,{file:blob,result:extracted,signal:ctrl.signal,current:isCurrent,authorize,onUnavailable:unavailable,
        onPassage:({text,number,warning})=>{
          if(!isCurrent())return;
          if(!text||text.length>3000){hint.textContent="Choose a passage of 1 to 3,000 characters.";return false;}
          if(a.passage.value.trim()&&a.passage.value!==text&&!window.confirm("Replace the current passage with this selection?"))return false;
          selectedText=text;manual=false;
          a.passage.value=text;a.locator.value="Page "+number;
          if(warning)warnings=[...new Set([...warnings,warning])];
          a.passage.dispatchEvent(new Event("input",{bubbles:true}));compare(true);
        }});
    }catch(error){
      if(!isCurrent())return;
      if(error.status===401||error.status===403||error.status===409)return unavailable();
      hint.textContent="Reading failed. Verify the original and transcribe the passage manually.";
      warnings=["Automatic extraction was incomplete."];a.verified.checked=false;compare();
    }finally{if(isCurrent())read.disabled=false;}
  };
  root.querySelector("#rv-analyze").onclick=()=>compare(true);
  for(const control of [a.workId,a.newDate,a.passage,a.summary,a.uncertainty,a.locator])control.addEventListener("input",()=>{a.verified.checked=false;compare();});compare();
  bind(root.querySelector("#original-form"),async(p,id)=>{
    if(p.original.size>25*1024*1024||!p.original.size)throw Error("Choose a non-empty original up to 25 MiB.");
    const hash=await digest(p.original),existing=Object.keys(packet.fileHashes).find(x=>packet.fileHashes[x]===hash);
    if(existing){
     if(a.fileId.value!==existing){
       f.reset();a.fileId.value=existing;root.querySelector("#rv-prior").textContent="";
       selectOriginal();f.removeAttribute("data-unsaved");
       f.querySelector("[data-save-state]").textContent="Original selected. This form does not autosave.";
     }
     root.querySelector("#original-form output").textContent="Already on file. The matching original is selected.";return;}
    await uploadDocument({file:p.original,id,caseId,scope,request,shouldCancel:()=>!current(),onProgress:x=>{if(current())root.querySelector("#original-form output").textContent=x.phase;}});
    history.replaceState(null,"",base+"/new/"+id);
    await refresh();
  });
  bind(f,async(p,id)=>{
    if(!packet.fileHashes[p.fileId])throw Error("A verified saved original is required.");
    if(Boolean(p.workId)!==Boolean(p.newDate))throw Error("Select both the docket item and its replacement date, or leave both blank.");
    const approvedEffects=assistance?assistance.forSave():{};
    if(checkedFile){
      const fresh=await review("detail",{caseId});
      if(fresh.frame!==packet.frame||!fresh.cleanFiles.includes(p.fileId)||fresh.fileHashes[p.fileId]!==packet.fileHashes[p.fileId]||checkedFile!==p.fileId)
        throw Error("The verified original or matter changed. Refresh and compare again.");
    }
    const x=await review("propose",{...p,...approvedEffects,caseId,requestId:id,confirmed:true,fileHash:packet.fileHashes[p.fileId],frame:packet.frame,
     uncertainty:[manual||p.passage!==selectedText?"Counsel entered or edited this passage. Compare it with the stored original.":"Counsel selected text on this device. Verify it against the stored original.",p.uncertainty,...warnings].filter(Boolean).join(" ").slice(0,1000)});
    f.removeAttribute("data-unsaved");go(base+"/"+x.id);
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
    '<p class="rv-sub">Approval updates the brief and assigns the next action. '+(x.work_id?"It replaces the selected date and withdraws the earlier linked date release. ":x.supersedes?"It withdraws the client text update linked to the decision being replaced. ":"")+'No new client update is sent.</p>'+
    (!stale?submit("Approve and assign"):'<output role="status"></output>')+
    (!stale?'<button type="submit" name="defer" formnovalidate class="secondary">Defer with reason</button>':"")+
    '<button type="submit" name="reject" formnovalidate class="secondary">Reject proposal</button></form></section>':
    '<section class="rv-sheet"><h2>'+esc(x.status==="rejected"?"Proposal rejected":"Decision recorded")+'</h2><p>'+esc(x.rationale)+'</p><p class="rv-sub">'+esc(time(x.decided_at))+' · Manila</p>'+
    (x.accepted_summary?'<h3>Approved brief</h3><p>'+esc(x.accepted_summary)+'</p>':"")+
    (assigned?'<h3>Next action</h3><p>'+esc(assigned.label)+'</p><small>'+esc(assigned.assigneeName+" · "+assigned.state)+'</small>':"")+
    (x.task_id?link("#assignments/"+caseId,"Check follow-through"):"")+'</section>';
 const recipient=packet.recipient;
 const releaseAllowed=x.release_current===true&&active&&recipient?.id===c.recipient_id&&recipient?.name;
 const client=releaseAllowed?'<details class="rv-sheet"><summary>Prepare a client update</summary><form id="rv-release">'+
   '<p>Recipient · <strong>'+esc(recipient.name)+'</strong><small>Account reference · '+esc(recipient.id)+'</small></p>'+
   '<p>Client view · '+esc(c.title)+'</p>'+
   (x.accepted_date?'<p>Confirmed date · '+esc(date(x.accepted_date))+'</p>':'<p>Matter update</p>')+
   area("Exact text for the client","body",x.accepted_date?"The date on your matter has changed. The confirmed date is "+date(x.accepted_date)+".":"",1500)+
   '<small>Revoking a release cannot recall a copy already downloaded.</small>'+
   check("I approve this exact update for this recipient.")+submit("Release to client portal")+'</form></details>':"";
 show(shell("Review the change")+'<nav class="rv-jump" aria-label="Review sections"><a href="#effects" data-review-jump="effects">'+list.filter(f=>!f.resolved_at).length+' open checks ↓</a><a href="#decision" data-review-jump="decision">'+(pending?"Go to decision":"Recorded decision")+' ↓</a></nav>'+missing+'<div class="rv-grid"><div><section class="rv-source"><p class="rv-tag">'+esc(x.status+" · version "+x.version)+'</p>'+
    '<h2>'+esc(fileName(x.file_id))+'</h2><p>'+esc(x.locator)+'</p><blockquote>'+esc(x.passage)+'</blockquote><small>Passage submitted for review. Check the wording against the original.</small>'+
    '<button type="button" class="secondary" data-op="office-download" data-id="'+esc(x.file_id)+'">Download original</button>'+
    originDetails(x,base)+(x.uncertainty?warn(x.uncertainty):"")+
    (x.previous_summary?'<div class="rv-compare"><h3>On file when proposed</h3><p>'+esc(x.previous_summary)+'</p><h3>Proposed revision</h3><p>'+esc(x.proposed_summary)+'</p></div>':"")+
    (x.work_id?'<div class="rv-dates"><div><small>Earlier date</small><strong>'+esc(date(x.prior_date))+'</strong></div><div><small>Proposed</small><strong>'+esc(date(x.proposed_date))+'</strong></div>'+(x.accepted_date?'<div><small>Confirmed</small><strong>'+esc(date(x.accepted_date))+'</strong></div>':"")+'</div>':"")+
    '</section>'+
    '<section class="rv-sheet" tabindex="-1" id="effects"><h2>Work to check · '+list.filter(f=>!f.resolved_at).length+' open</h2>'+
    (list.map(f=>evidence(f)+(f.resolved_at?'<p class="rv-done">Reviewed · '+esc(f.resolution)+'</p>':pending||!active?"":'<details><summary>Record follow-through</summary><form data-finding="'+esc(f.id)+'">'+
    (!x.superseded_by&&["draft","note"].includes(f.kind)?area("New version, if needed","replacement","",10000,false):"")+
    (f.kind==="release"?link("#manage/"+caseId,"Review or revoke the previous release"):"")+
    area("What was checked or changed?","reason")+check("I checked this item against the decision.")+submit("Complete check")+'</form></details>')).join("")||'<p>No supported match was identified. Check for other effects.</p>')+
    '</section></div><div id="decision" tabindex="-1">'+decision+client+'</div></div>');
 for(const jump of root.querySelectorAll("[data-review-jump]"))jump.onclick=ev=>{ev.preventDefault();const target=root.querySelector("#"+jump.dataset.reviewJump);target.focus({preventScroll:true});target.scrollIntoView({block:"start"});};
 const form=root.querySelector("#decision-form");
 if(form)form.oninput=ev=>{if(ev.target.name!=="verified")form.elements.verified.checked=false;};
 if(form)bind(form,async(p,requestId,btn)=>{
   if(!p.verified||!p.reason?.trim())throw Error("Check the evidence and record the reason.");
   const decision=["reject","defer"].includes(btn?.name)?btn.name:"approve";
   const grantId=t.members.find(m=>m.id===p.assignee&&m.available)?.grantId||null;
   await review("decide",{...p,caseId,requestId,confirmed:true,decision,grantId,changeId:x.id,version:x.version});await refresh();
 });
 root.querySelectorAll("[data-finding]").forEach(f=>bind(f,async(p,requestId)=>{
  await review("resolve",{...p,caseId,requestId,confirmed:true,changeId:x.id,version:x.version,findingId:f.dataset.finding});await refresh();
 }));
 const release=root.querySelector("#rv-release");
 if(release)release.elements.body.oninput=()=>{release.elements.verified.checked=false;};
 if(release)bind(release,async(p,requestId)=>{
   await review("publish",{caseId,recipient:recipient.id,recipientName:recipient.name,matterTitle:c.title,body:p.body,confirmed:true,requestId,expectedDate:x.accepted_date,changeId:x.id});
   release.innerHTML='<p role="status">Released to the approved recipient.</p>';
 });
}
