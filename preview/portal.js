import {searchRows} from "/portal-resources.js?v=19";
import { officeRoutes,officeTitles,normalizeOffice,renderOffice,formFor } from "/portal-office.js?v=19";
const el=id=>document.getElementById(id);
const content=el("portal-content");
const escape=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const fmtDate=v=>{if(!v)return "";const d=new Date(v.length===10?v+"T12:00:00Z":v);return Number.isFinite(+d)?new Intl.DateTimeFormat("en-PH",{day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Manila"}).format(d):""};
const peso=n=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(Number(n)/100);
const intro=(k,t,p)=>'<div class="portal-intro"><p class="eyebrow">'+escape(k)+'</p><h1>'+escape(t)+'</h1><p>'+escape(p)+'</p></div>';
const request=async(op,fields={})=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
    const response=await fetch("/api/client-portal",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({op,...fields}),signal:controller.signal});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Object.assign(new Error(data.error||"Could not complete the request. Try again."),{status:response.status});
    return data;
  }catch(err){if(err.name==="AbortError")throw Error("The connection did not respond. Refresh before repeating any record change.");throw err;}
  finally{clearTimeout(timer);}
};
let state=null,scope="",role="",factor="",epoch=0,busy=false,officeData=null,publishRequest="",officeForm=null,restoreFocus=null;
const view=()=>{const v=location.hash.slice(1).split("/")[0];return officeRoutes.has(v)||v==="manage"?v:"client";};
const selected=()=>location.hash.split("/")[1]||"";
const author=()=>["attorney","review_operator"].includes(role);
function normalizeRoute(){
  let dest=view();
  if((officeRoutes.has(dest)||dest==="manage")&&!author())dest="client";
  if(dest==="client"&&role==="attorney")dest="office";
  if(dest!==view())history.replaceState(null,"","#"+dest);
}
function closeOffice(){
  const d=el("office-dialog");if(d?.open)d.close();
  officeForm=null;document.documentElement.classList.remove("office-dialog-open");
  const trigger=restoreFocus;restoreFocus=null;if(trigger?.isConnected)trigger.focus();
}
function openOffice(op,id,trigger){
  if(!author()||!officeData)throw Error("Open authorized office records first.");
  officeForm=formFor(officeData,op,id);restoreFocus=trigger;
  el("office-dialog-title").textContent=officeForm.title;
  el("office-fields").innerHTML=officeForm.body;
  el("office-submit").textContent=officeForm.submit;
  el("office-error").textContent="";
  el("office-dialog").showModal();document.documentElement.classList.add("office-dialog-open");
  el("office-fields").querySelector("input:not([type=hidden]),textarea,select")?.focus();
}
const kindLabel=k=>({update:"Attorney update",milestone:"Confirmed date",fee:"Approved fee",document:"Released document"})[k]||"Update";
const status=(message,error=false)=>{const n=el("portal-message");if(n){n.textContent=message;n.classList.toggle("error",error);}};
function nav(){
  const ready=state?.state==="ready";
  el("logout").hidden=!ready&&state?.state!=="mfa";
  el("client-nav").hidden=!ready||!["client","review_operator"].includes(role);
  el("manage-nav").hidden=!ready||!author();
  el("office-nav").hidden=!ready||!author();
  for(const id of ["office-nav","manage-nav","client-nav"]) {
    const active=id==="office-nav"?officeRoutes.has(view()):id==="manage-nav"?view()==="manage":view()==="client";
    if(active)el(id).setAttribute("aria-current","page");else el(id).removeAttribute("aria-current");
  }
}
function signedOut(message=""){
  ++epoch;closeOffice();officeData=null;state={state:"signed_out"};scope="";role="";factor="";nav();
  content.innerHTML=intro(officeRoutes.has(view())||view()==="manage"?"PRIVATE PRACTICE":"CONFIDENTIAL CLIENT ACCESS",officeRoutes.has(view())||view()==="manage"?"Attorney workspace":"Client portal","Use the account approved for this practice. Records are saved on the server, not in this browser.")+
    '<section class="auth-panel"><h2>Sign in</h2><form id="login-form"><label>Email address<input type="email" name="email" autocomplete="username" required maxlength="254"></label><label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="512"></label><button class="primary" type="submit">Sign in</button><output id="portal-message" role="status"></output></form><p class="fine">Only authorized accounts can access the portal. Two-factor verification is required.</p></section>';
  status(message,!!message);
}
function mfa(){
  nav();
  content.innerHTML=intro("ACCOUNT VERIFICATION","Verify your identity","Enter the six-digit code from your authenticator before opening confidential records.")+
    '<section class="auth-panel"><h2>Authenticator</h2>'+
    (state.hasAuthenticator||factor?'<form id="mfa-form"><label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="primary" type="submit">Verify and continue</button><output id="portal-message" role="status"></output></form>':
    '<p>Set up an authenticator with your approved account.</p><button type="button" class="primary" data-op="enroll">Set up authenticator</button><div id="enroll-result"></div><output id="portal-message" role="status"></output>')+'</section>';
}
const notice=()=>scope==="review"?'<div class="review-notice">Authorized review account · fictional records only. Changes persist on the server.</div>':"";
function errorScreen(message){
  content.innerHTML=intro("PRACTICE ACCESS",officeRoutes.has(view())||view()==="manage"?"Attorney workspace":"Client portal","Refresh your records before repeating any interrupted change.")+'<section class="auth-panel"><h2>Access could not be completed</h2><p>'+escape(message)+'</p><button class="primary" data-op="retry">Retry</button><output id="portal-message" role="status"></output></section>';
}
async function load(){
  const token=++epoch;
  try{
    state=await request("state");
    if(token!==epoch)return;
    if(state.state==="signed_out"){signedOut();return;}
    if(state.state==="mfa"){mfa();return;}
    if(state.state!=="ready"||!state.memberships?.length)throw Error("No approved account access.");
    const wanted=state.memberships.find(m=>m.scope===scope)||state.memberships.find(m=>m.scope==="live")||state.memberships[0];
    scope=wanted.scope;role=wanted.role;normalizeRoute();nav();
    await records(token);
  }catch(e){if(token!==epoch)return;if(e.status===401)signedOut(e.message);else errorScreen(e.message);}
}
function item(x){
  return '<article class="release-row"><div class="release-marker">'+escape(kindLabel(x.kind))+'</div><div><p class="matter-label">'+escape(x.matterLabel)+'</p><h3>'+escape(x.title)+'</h3>'+
    (x.date?'<p class="date">'+escape(fmtDate(x.date))+'</p>':"")+'<p class="release-body">'+escape(x.body)+'</p>'+
    (x.kind==="fee"&&Array.isArray(x.rows)?'<dl class="fee-lines">'+x.rows.map(r=>'<div><dt>'+escape(r.category)+'</dt><dd>'+escape(peso(r.centavos))+'</dd></div>').join("")+'</dl>':"")+
    '<div class="release-foot"><small>Released '+escape(fmtDate(x.created_at))+'</small>'+
    (x.kind==="document"?'<button type="button" class="secondary" data-op="download" data-id="'+escape(x.id)+'">Download document</button>':"")+'</div></div></article>';
}
async function records(token=++epoch){
  if(state?.state!=="ready")return;
  const route=view(),managing=route==="manage",isOffice=officeRoutes.has(route);
  nav();
  content.innerHTML=intro(isOffice?"PRIVATE OFFICE":managing?"ATTORNEY RELEASE CONTROL":"CONFIDENTIAL CLIENT ACCESS",isOffice?officeTitles[route]:managing?"Client releases":"Your matter updates","Retrieving authorized server records.")+notice()+'<p role="status">Retrieving your records…</p>';
  if(isOffice){
    const {result}=await request(route==="matter"?"office.detail":"office",{scope,...(route==="matter"?{id:selected()}: {})});if(token!==epoch)return;
    officeData=normalizeOffice(result);content.innerHTML=renderOffice(officeData,route,selected(),notice());return;
  }
  if(managing){
    const [releases,office]=await Promise.all([request("author",{scope}),request(selected()?"office.detail":"office",{scope,...(selected()?{id:selected()}: {})})]);
    if(token!==epoch)return;
    officeData=normalizeOffice(office.result);manage(releases.result);return;
  }
  const {result}=await request("client",{scope});
  if(token!==epoch)return;
  if(!Array.isArray(result))throw Error("Client records response was incomplete.");
  officeData=null;const rows=result;
  const next=rows.filter(x=>x.kind==="milestone"&&x.date&&x.date>=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Manila"}).format(new Date())).sort((a,b)=>a.date.localeCompare(b.date))[0];
  const list=rows.filter(x=>x!==next);
  content.innerHTML=intro("CONFIDENTIAL CLIENT ACCESS","Your matter updates","Your attorney’s expressly released records.")+notice()+
    (next?'<section class="next-date"><p class="eyebrow">NEXT CONFIRMED DATE</p><h2>'+escape(fmtDate(next.date))+'</h2><p>'+escape(next.title)+'</p><p>'+escape(next.body)+'</p></section>':"")+
    '<div class="section-head"><h2>Shared with you</h2><button class="text-button" type="button" data-op="refresh">Refresh</button></div><section class="release-list">'+(list.length?list.map(item).join(""):'<div class="empty"><h3>No '+(next?"other ":"")+'updates have been released.</h3><p>New approved records will appear here when counsel publishes them.</p></div>')+'</section><output id="portal-message" role="status"></output>';
}
function manage(data){
  const recipients=Array.isArray(data?.recipients)?data.recipients:[];
  const releases=Array.isArray(data?.releases)?data.releases:[];
  const cases=officeData.cases.filter(c=>c.stage==="engaged"&&c.recipient_id&&recipients.some(r=>r.id===c.recipient_id));
  const options=cases.map(c=>'<option value="'+escape(c.id)+'"'+(c.id===selected()?' selected':'')+'>'+escape(c.file_ref+" · "+c.title)+'</option>').join("");
  publishRequest=crypto.randomUUID();
  content.innerHTML=intro("ATTORNEY RELEASE CONTROL","Client releases","Review and publish an exact, recipient-bound snapshot. Internal records are never published automatically.")+notice()+
    '<p class="office-button-row"><a class="office-link" href="#office">Back to desk</a><a class="office-link" href="#matters">Open matter register</a></p>'+
    '<div class="manage-grid"><section class="publish-panel"><h2>Release a record</h2><form id="publish-form"><label>Engaged matter<select aria-label="Engaged matter" id="release-case" name="caseId" required><option value="">Choose matter</option>'+options+'</select></label><p id="release-recipient" class="office-form-note">Choose a matter to see its authorized recipient.</p>'+
    '<label>Type<select aria-label="Release type" name="kind" id="release-kind"><option value="update">Attorney update</option><option value="milestone">Confirmed date</option><option value="fee">Approved fee</option><option value="document">Approved document</option><option value="file">Approved uploaded file</option></select></label>'+
    '<label>Title<input name="title" required maxlength="160"></label><label>Message<textarea name="body" rows="4" required maxlength="10000"></textarea></label><div id="kind-fields"></div>'+
    '<label class="approval"><input type="checkbox" name="confirmed" required><span>I have reviewed and explicitly approve this exact record for the selected recipient.</span></label><button class="primary" type="submit" '+(!cases.length?"disabled":"")+'>Publish approved release</button><output id="portal-message" role="status"></output></form></section>'+
    '<section class="managed-history"><div class="section-head"><h2>Release history</h2><button type="button" class="text-button" data-op="refresh">Refresh</button></div>'+
    (releases.length?releases.map(x=>'<article class="managed-row"><div class="managed-meta"><span>'+escape(kindLabel(x.kind))+'</span><span class="'+(x.revoked_at?"revoked":"approved")+'">'+(x.revoked_at?"Revoked":"Published")+'</span></div><h3>'+escape(x.title)+'</h3><p>'+escape(x.matterLabel)+'</p><p class="release-body">'+escape(x.body)+'</p><div class="release-foot"><small>'+escape(fmtDate(x.approved_at))+'</small>'+(!x.revoked_at?'<button class="secondary" type="button" data-op="revoke" data-id="'+escape(x.id)+'">Revoke</button>':"")+'</div></article>').join(""):'<div class="empty">No releases yet.</div>')+'</section></div>';
  fields();
}
function fields(){
  const kind=el("release-kind")?.value;
  const box=el("kind-fields");if(!box)return;
  const c=officeData?.cases.find(x=>x.id===el("release-case")?.value);
  const r=officeData?.recipients.find(x=>x.id===c?.recipient_id);
  const caption=el("release-recipient");if(caption)caption.textContent=r?"Authorized recipient: "+r.name:"Choose a matter with an authorized recipient.";
  const work=officeData?.work.filter(x=>x.case_id===c?.id&&x.state==="confirmed"&&x.kind!=="task")||[];
  const files=officeData?.files.filter(x=>x.case_id===c?.id)||[];
  box.innerHTML=kind==="milestone"?'<label>Confirmed docket item<select aria-label="Confirmed docket item" name="workId" required><option value="">Choose confirmed date</option>'+work.map(w=>'<option value="'+escape(w.id)+'">'+escape(fmtDate(w.due)+" · "+w.label)+'</option>').join("")+'</select></label>':kind==="fee"?'<label>Approved amount (PHP)<input name="amount" inputmode="decimal" pattern="[0-9]+(\\.[0-9]{1,2})?" required></label>':kind==="document"?'<label>Approved document text<textarea name="documentText" rows="7" maxlength="100000" required></textarea></label>':kind==="file"?'<label>Approved uploaded document<select aria-label="Approved uploaded document" name="fileId" required><option value="">Choose exact file</option>'+files.map(f=>'<option value="'+escape(f.id)+'">'+escape(f.name)+'</option>').join("")+'</select></label><p class="office-form-note">Only this immutable file is released, not the matter folder or any private notes.</p>':"";
}
document.addEventListener("change",e=>{if(["release-kind","release-case"].includes(e.target.id))fields();});
el("office-dialog").addEventListener("cancel",e=>{e.preventDefault();if(!busy)closeOffice();});
el("office-dialog").addEventListener("click",e=>{if(e.target===el("office-dialog")&&!busy){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeOffice();}});
el("office-cancel").addEventListener("click",()=>{if(!busy)closeOffice();});
el("office-form").addEventListener("submit",async e=>{
  e.preventDefault();if(busy||!officeForm)return;busy=true;
  const submit=el("office-submit"),error=el("office-error");submit.disabled=true;error.textContent="Saving…";
  const form=officeForm,payload=Object.fromEntries(new FormData(e.target));
  try{
    if(form.action==="file.add"){
      const file=payload.file;
      if(!(file instanceof File)||!file.size||file.size>2097152)throw Error("Choose a PDF, PNG or JPEG file up to 2 MiB.");
      const ext=file.name.toLowerCase().split(".").pop(),mime={pdf:"application/pdf",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg"}[ext];
      if(!mime)throw Error("Unsupported document type.");
      const bytes=new Uint8Array(await file.arrayBuffer());let binary="";
      for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      Object.assign(payload,{name:file.name,mime,base64:btoa(binary)});delete payload.file;
    }
    await request(form.resource?"office.resource":"office.action",{scope,action:form.action,payload});closeOffice();await records();status("Record saved.");
  }catch(err){if(err.status===401)signedOut(err.message);else if(el("office-dialog").open)error.textContent=err.message;else errorScreen(err.message);}
  finally{busy=false;submit.disabled=false;}
});
document.addEventListener("submit",async e=>{
  const form=e.target;if(!["login-form","mfa-form","publish-form"].includes(form.id))return;
  e.preventDefault();if(busy)return;busy=true;
  const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
  const values=Object.fromEntries(new FormData(form));status("Processing…");
  try{
    if(form.id==="login-form"){await request("auth.password",{email:values.email,password:values.password});form.reset();await load();}
    else if(form.id==="mfa-form"){await request("auth.mfa",{code:values.code,...(factor?{factor}:{})});factor="";await load();}
    else{
      const c=officeData?.cases.find(x=>x.id===values.caseId);
      if(!c?.recipient_id)throw Error("Choose an engaged matter with an authorized recipient.");
      await request("publish",{scope,...values,kind:values.kind==="file"?"document":values.kind,recipient:c.recipient_id,requestId:publishRequest,confirmed:form.elements.confirmed.checked});
      await records();status("Release published and saved.");
    }
  }catch(err){if(err.status===401&&form.id!=="login-form")signedOut(err.message);else status(err.message,true);}
  finally{busy=false;if(button?.isConnected)button.disabled=false;}
});
document.addEventListener("click",async e=>{
  const officeButton=e.target.closest("[data-office]");
  if(officeButton){if(!busy){try{openOffice(officeButton.dataset.office,officeButton.dataset.id,officeButton);}catch(err){status(err.message,true);}}return;}
  const b=e.target.closest("[data-op],#logout");if(!b||busy)return;
  const op=b.id==="logout"?"logout":b.dataset.op;
  busy=true;b.disabled=true;
  try{
    if(op==="logout"){await request("auth.logout");signedOut();}
    else if(op==="retry")await load();
    else if(op==="refresh")await records();
    else if(op==="enroll"){
      const data=await request("auth.enroll");
      if(!data.factor||!data.setupKey)throw Error("Authenticator setup unavailable.");
      factor=data.factor;
      const target=el("enroll-result");
      target.innerHTML='<p>Add this setup key to your authenticator app. Do not share it.</p><code class="setup-key">'+escape(data.setupKey)+'</code><form id="mfa-form"><label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="primary" type="submit">Verify and continue</button></form>';
      b.hidden=true;
    }else if(op==="download"||op==="office-download"){
      const {result}=await request(op==="download"?"document":"office.file",{scope,id:b.dataset.id});
      if(!result)throw Error("Document unavailable.");
      let blob;
      if(typeof result.text==="string"&&result.mime==="text/plain")blob=new Blob([result.text],{type:"text/plain;charset=utf-8"});
      else if(["application/pdf","image/png","image/jpeg"].includes(result.mime)&&typeof result.base64==="string"){
        const binary=atob(result.base64),bytes=new Uint8Array(binary.length);
        for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
        blob=new Blob([bytes],{type:result.mime});
      }else throw Error("Document response unavailable.");
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a");a.href=url;a.download=String(result.name||"approved-document.txt").replace(/[\\/:*?"<>|]/g,"_");document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }else if(op==="google-remove"){
      const link=officeData?.links.find(x=>x.id===b.dataset.id);
      if(!link||!confirm("Remove this reference? The original Google file is unchanged."))return;
      await request("office.resource",{scope,action:"google.remove",payload:{id:link.id,caseId:link.case_id}});await records();status("Reference removed.");
    }else if(op==="matter-search"||op==="conflict-search"){
      const conflict=op==="conflict-search",target=el(conflict?"conflict-results":"matter-results");
      if(!target)return;
      target.textContent="Searching…";
      try{
        const term=el(conflict?"conflict-term":"matter-term").value.trim();
        if(term.length<2)throw Error("Enter at least two characters.");
        const {result}=await request("office.search",{scope,term,exclude:conflict?b.dataset.id:null});
        target.innerHTML=searchRows(result,conflict);
      }catch(err){target.textContent=err.message;}
    }else if(op==="revoke"){
      if(!confirm("Revoke this release? The recipient will no longer be able to access it."))return;
      await request("revoke",{scope,id:b.dataset.id,confirmed:true});await records();status("Release revoked.");
    }
  }catch(err){if(err.status===401)signedOut(err.message);else{status(err.message,true);if(!el("portal-message"))errorScreen(err.message);}}
  finally{busy=false;if(b.isConnected)b.disabled=false;}
});
window.addEventListener("hashchange",()=>{if(state?.state==="ready"){closeOffice();normalizeRoute();records().catch(e=>e.status===401?signedOut(e.message):errorScreen(e.message));}else if(state?.state==="signed_out")signedOut();});
load();
