import {searchRows} from "/portal-resources.js?v=23";
import { officeRoutes,officeTitles,normalizeOffice,renderOffice,formFor } from "/portal-office.js?v=23";
import {refreshButton,switchChevron,releaseIdentity,recipientAccess} from "/portal-ui.js?v=23";
const el=id=>document.getElementById(id);
const content=el("portal-content");
const escape=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const fmtDate=v=>{if(!v)return "";const d=new Date(v.length===10?v+"T12:00:00Z":v);return Number.isFinite(+d)?new Intl.DateTimeFormat("en-PH",{day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Manila"}).format(d):""};
const peso=n=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(Number(n)/100);
const intro=(k,t,p)=>'<div class="portal-intro">'+(k?'<p class="eyebrow">'+escape(k)+'</p>':"")+'<h1>'+escape(t)+'</h1>'+(p?'<p>'+escape(p)+'</p>':"")+'</div>';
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
let state=null,scope="",role="",epoch=0,busy=false,officeData=null,publishRequest="",officeForm=null,restoreFocus=null,clientRecords=[],clientFilter="all";
const view=()=>{const v=location.hash.slice(1).split("/")[0];return officeRoutes.has(v)||v==="manage"?v:"client";};
const selected=()=>location.hash.split("/")[1]||"";
const author=()=>["attorney","review_operator"].includes(role);
const membership=()=>state?.memberships?.find(m=>m.scope===scope);
const recipient=()=>recipientAccess(membership());
function normalizeRoute(){
  let dest=view();
  if((officeRoutes.has(dest)||dest==="manage")&&!author())dest="client";
  if(dest==="client"&&!recipient()&&author())dest="office";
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
const navDialog=el("practice-nav"),navTrigger=el("practice-menu-trigger"),moreTrigger=el("practice-more"),desktopNav=matchMedia("(min-width: 1000px)");
const railNav=()=>desktopNav.matches&&view()!=="client";
let navRestore=null;
function closePracticeNav(restore=false){
  if(navDialog.open)navDialog.close();
  document.documentElement.classList.remove("practice-nav-open");
  for(const trigger of [navTrigger,moreTrigger])trigger.setAttribute("aria-expanded","false");
  if(restore&&!railNav()&&navRestore?.getClientRects().length)navRestore.focus();
  navRestore=null;
}
function syncPracticeNav(){
  if(state?.state!=="ready"){closePracticeNav();return;}
  if(railNav()){
    if(document.documentElement.classList.contains("practice-nav-open"))closePracticeNav();
    if(!navDialog.open){
      const previous=document.activeElement;navDialog.show();
      const target=previous&&previous!==document.body&&previous.getClientRects().length?previous:el("portal-main");
      target.focus({preventScroll:true});
    }
  }else if(navDialog.open&&!document.documentElement.classList.contains("practice-nav-open"))closePracticeNav();
}
function openPracticeNav(trigger){
  if(state?.state!=="ready"||railNav()||navDialog.open)return;
  navRestore=trigger;navDialog.showModal();
  document.documentElement.classList.add("practice-nav-open");
  for(const node of [navTrigger,moreTrigger])node.setAttribute("aria-expanded","true");
  el("practice-nav-close").focus({preventScroll:true});
}
navTrigger.addEventListener("click",()=>openPracticeNav(navTrigger));
moreTrigger.addEventListener("click",()=>openPracticeNav(moreTrigger));
el("practice-nav-close").addEventListener("click",()=>closePracticeNav(true));
navDialog.addEventListener("cancel",e=>{e.preventDefault();closePracticeNav(true);});
navDialog.addEventListener("close",()=>{
  if(!navDialog.open){document.documentElement.classList.remove("practice-nav-open");for(const node of [navTrigger,moreTrigger])node.setAttribute("aria-expanded","false");}
});
navDialog.addEventListener("click",e=>{
  if(railNav())return;
  if(e.target.closest("a,#logout")){closePracticeNav();return;}
  if(e.target===navDialog){
    const r=navDialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closePracticeNav(true);
  }
});
desktopNav.addEventListener("change",()=>{closePracticeNav();syncPracticeNav();});
function nav(){
  const ready=state?.state==="ready",route=view(),isAuthor=ready&&author(),clientView=route==="client";
  document.documentElement.dataset.portalAccess=ready?"private":"public";
  document.documentElement.dataset.portalView=clientView?"client":"office";
  document.title=(ready?(clientView?"Your matter updates":route==="manage"?"Client releases":officeTitles[route]||"Private practice"):"Private practice")+" · Calibugan";
  el("logout").hidden=!ready;
  navTrigger.hidden=!ready;
  el("mobile-practice-nav").hidden=!isAuthor||clientView;
  el("public-profile-link").hidden=ready;
  el("portal-context").hidden=!ready;
  el("portal-context").textContent=clientView?"Client portal":"Attorney workspace";
  el("practice-office-group").hidden=!isAuthor||clientView;
  el("practice-review-group").hidden=true;
  el("practice-client-group").hidden=!ready||!recipient()||clientView;
  el("practice-scope").hidden=!ready||scope!=="review";
  el("practice-nav-title").textContent=clientView?"Your account":"Your practice";
  el("practice-nav-mode").textContent=clientView?"Client portal":"Attorney workspace";
  const switcher=el("workspace-switch");
  switcher.hidden=!ready||!isAuthor||!recipient();
  switcher.href=clientView?"#office":"#client";
  switcher.innerHTML=(clientView?"Attorney desk":"Client portal")+' '+switchChevron;
  const account=ready?state.account:null,email=account?.email||"",name=membership()?.name?.trim()||account?.name||"";
  el("practice-account").hidden=!ready;
  el("account-name").textContent=ready?(name&&name!==email?name:"Signed-in account"):"";
  el("account-email").textContent=ready?(email||"Account identity unavailable"):"";
  el("account-access").textContent=ready?(isAuthor?(recipient()?"Attorney and client access":"Attorney access"):"Client access"):"";
  const choices=ready?state.memberships.filter(m=>["live","review"].includes(m.scope)):[];
  el("account-scope").hidden=choices.length<2;
  const chooser=el("workspace-scope");chooser.replaceChildren();
  for(const choice of choices){const option=document.createElement("option");option.value=choice.scope;option.textContent=choice.scope==="live"?"Live practice":"Review workspace";option.selected=choice.scope===scope;chooser.append(option);}
  const activeRoute=route==="matter"?"matters":route;
  for(const node of document.querySelectorAll("[data-section]")){
    if(node.dataset.section===activeRoute)node.setAttribute("aria-current","page");else node.removeAttribute("aria-current");
  }
  if(!["office","matters","docket","client"].includes(activeRoute))moreTrigger.setAttribute("aria-current","page");else moreTrigger.removeAttribute("aria-current");
  syncPracticeNav();
}
function signedOut(message=""){
  ++epoch;closeOffice();officeData=null;clientRecords=[];clientFilter="all";state={state:"signed_out"};scope="";role="";nav();
  content.innerHTML=intro(officeRoutes.has(view())||view()==="manage"?"PRIVATE PRACTICE":"CONFIDENTIAL CLIENT ACCESS",officeRoutes.has(view())||view()==="manage"?"Attorney workspace":"Client portal","A private space for your legal matters. Sign in with your approved account.")+
    '<section class="auth-panel"><h2>Sign in</h2><form id="login-form"><label>Email address<input type="email" name="email" autocomplete="username" required maxlength="254"></label><label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="512"></label><button class="primary" type="submit">Sign in</button><output id="portal-message" role="status"></output></form><p class="fine">Only approved accounts can access private practice records.</p></section>';
  status(message,!!message);
}
const notice=()=>scope==="review"?'<p class="scope-note"><span aria-hidden="true">•</span> Review workspace · fictional records</p>':'<p class="scope-note scope-live"><span aria-hidden="true">•</span> Live practice</p>';
function errorScreen(message){
  content.innerHTML=intro("PRACTICE ACCESS",officeRoutes.has(view())||view()==="manage"?"Attorney workspace":"Client portal","Refresh your records before repeating any interrupted change.")+'<section class="auth-panel"><h2>Access could not be completed</h2><p>'+escape(message)+'</p><button class="primary" data-op="retry">Retry</button><output id="portal-message" role="status"></output></section>';
}
async function load(){
  const token=++epoch;
  try{
    const received=await request("state");
    if(token!==epoch)return;
    state=received;
    if(state.state==="signed_out"){signedOut();return;}
    if(state.state!=="ready"||!state.memberships?.length)throw Error("No approved account access.");
    const requested=new URL(location.href).searchParams.get("scope")||scope;
    const wanted=state.memberships.find(m=>m.scope===requested)||state.memberships.find(m=>m.scope==="live")||state.memberships[0];
    scope=wanted.scope;role=wanted.role;normalizeRoute();nav();
    await records(token);
  }catch(e){if(token!==epoch)return;if(e.status===401)signedOut(e.message);else errorScreen(e.message);}
}
function item(x){
  const identity=releaseIdentity(x,kindLabel(x.kind));
  return '<article class="release-row"><div class="release-marker">'+escape(identity.marker)+'</div><div>'+(identity.matter?'<p class="matter-label">'+escape(identity.matter)+'</p>':'')+'<h3>'+escape(identity.heading)+'</h3>'+
    (x.date?'<p class="date">'+escape(fmtDate(x.date))+'</p>':"")+'<p class="release-body">'+escape(x.body)+'</p>'+
    (x.kind==="fee"&&Array.isArray(x.rows)?'<dl class="fee-lines">'+x.rows.map(r=>'<div><dt>'+escape(r.category)+'</dt><dd>'+escape(peso(r.centavos))+'</dd></div>').join("")+'</dl>':"")+
    '<div class="release-foot"><small>Released '+escape(fmtDate(x.created_at))+'</small>'+
    (x.kind==="document"?'<button type="button" class="secondary" data-op="download" data-id="'+escape(x.id)+'">Download document</button>':"")+'</div></div></article>';
}
async function records(token=++epoch){
  if(state?.state!=="ready")return;
  const route=view(),managing=route==="manage",isOffice=officeRoutes.has(route);
  nav();
  content.innerHTML=intro("",isOffice?officeTitles[route]:managing?"Client releases":"Your matter updates","")+notice()+'<div class="records-loading" role="status"><span class="loading-line"></span><span class="loading-line short"></span><p>Retrieving your records…</p></div>';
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
  officeData=null;clientRecords=result;renderClient();
}
function renderClient(){
  const rows=[...clientRecords].sort((a,b)=>(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0));
  const today=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Manila"}).format(new Date());
  const next=rows.filter(x=>x.kind==="milestone"&&x.date&&x.date>=today).sort((a,b)=>a.date.localeCompare(b.date))[0];
  const documents=rows.filter(x=>x.kind==="document");
  const updates=rows.filter(x=>x.kind==="update");
  const list=rows.filter(x=>x!==next&&(clientFilter==="all"||(clientFilter==="documents"?x.kind==="document":x.kind==="update")));
  const tab=(value,label,count)=>'<button type="button" data-client-filter="'+value+'" aria-pressed="'+(clientFilter===value)+'">'+label+'<span>'+count+'</span></button>';
  content.innerHTML='<div class="client-heading">'+intro("YOUR PRIVATE PORTAL","Your matter updates","Updates and documents shared by your counsel.")+refreshButton()+'</div>'+notice()+
    (next?'<section class="next-date"><div><p class="eyebrow">NEXT CONFIRMED DATE</p><h2>'+escape(fmtDate(next.date))+'</h2><p class="next-date-matter">'+escape(next.matterLabel)+'</p></div><div><h3>'+escape(next.title)+'</h3><p>'+escape(next.body)+'</p></div></section>':"")+
    '<section class="client-records"><div class="section-head"><div><p class="eyebrow">FROM YOUR COUNSEL</p><h2>Shared with you</h2></div><span class="record-count">'+rows.length+' '+(rows.length===1?'record':'records')+'</span></div>'+
    (rows.length?'<div class="client-filters" aria-label="Filter released records">'+tab("all","All records",rows.filter(x=>x!==next).length)+tab("updates","Updates",updates.length)+tab("documents","Documents",documents.length)+'</div>':"")+
    '<div class="release-list">'+(list.length?list.map(item).join(""):'<div class="client-empty"><span class="empty-rule" aria-hidden="true"></span><h3>'+(!rows.length?'You’re in the right place.':clientFilter==='all'?'Everything shared is above.':clientFilter==='documents'?'No documents have been released.':'No updates in this view.')+'</h3><p>'+(!rows.length?'No updates have been released yet. Your approved updates, dates, and documents will appear here when counsel shares them.':clientFilter==='all'?'Any further updates and documents will appear here when counsel releases them.':'Choose All records to see the other records shared with you.')+'</p></div>')+'</div></section><p class="client-privacy">Only records approved for your account appear here.</p><output id="portal-message" role="status"></output>';
}

function manage(data){
  const recipients=Array.isArray(data?.recipients)?data.recipients:[];
  const releases=Array.isArray(data?.releases)?data.releases:[];
  const cases=officeData.cases.filter(c=>c.stage==="engaged"&&c.recipient_id&&recipients.some(r=>r.id===c.recipient_id));
  const options=cases.map(c=>'<option value="'+escape(c.id)+'"'+(c.id===selected()?' selected':'')+'>'+escape(c.file_ref+" · "+c.title)+'</option>').join("");
  publishRequest=crypto.randomUUID();
  content.innerHTML=intro("","Client releases","Approve exactly what each client may see.")+notice()+
    '<div class="manage-grid"><section class="publish-panel"><h2>Release a record</h2>'+(!cases.length?'<p class="release-prerequisite">Start with an engaged matter and its approved client account. Then choose the exact update, date, fee, or document to share.</p><a class="office-link" href="#matters">View matters <span aria-hidden="true">→</span></a>':'')+'<form id="publish-form" '+(!cases.length?'hidden':'')+'><label>Engaged matter<select aria-label="Engaged matter" id="release-case" name="caseId" required><option value="">Choose matter</option>'+options+'</select></label><p id="release-recipient" class="office-form-note">Choose a matter to see its authorized recipient.</p>'+
    '<label>Type<select aria-label="Release type" name="kind" id="release-kind"><option value="update">Attorney update</option><option value="milestone">Confirmed date</option><option value="fee">Approved fee</option><option value="document">Approved document</option><option value="file">Approved uploaded file</option></select></label>'+
    '<label>Title<input name="title" required maxlength="160" placeholder="For example: Prepare the property schedule" aria-describedby="release-title-help"></label><p id="release-title-help" class="office-form-note">Use a specific update or next step for the client.</p><label>Message<textarea name="body" rows="4" required maxlength="10000"></textarea></label><div id="kind-fields"></div>'+
    '<label class="approval"><input type="checkbox" name="confirmed" required><span>I have reviewed and explicitly approve this exact record for the selected recipient.</span></label><button class="primary" type="submit" '+(!cases.length?"disabled":"")+'>Publish approved release</button></form></section>'+
    '<section class="managed-history"><div class="section-head"><h2>Release history</h2>'+refreshButton()+'</div>'+
    (releases.length?releases.map(x=>'<article class="managed-row"><div class="managed-meta"><span>'+escape(kindLabel(x.kind))+'</span><span class="'+(x.revoked_at?"revoked":"approved")+'">'+(x.revoked_at?"Revoked":"Published")+'</span></div><h3>'+escape(x.title)+'</h3><p>'+escape(x.matterLabel)+'</p><p class="release-body">'+escape(x.body)+'</p><div class="release-foot"><small>'+escape(fmtDate(x.approved_at))+'</small>'+(!x.revoked_at?'<button class="secondary" type="button" data-op="revoke" data-id="'+escape(x.id)+'">Revoke</button>':"")+'</div></article>').join(""):'<div class="empty">No releases yet.</div>')+'</section></div><output id="portal-message" role="status"></output>';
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
el("workspace-scope").addEventListener("change",async e=>{
  const chooser=e.target;
  if(busy||state?.state!=="ready"){chooser.value=scope;return;}
  const wanted=state.memberships.find(m=>m.scope===chooser.value&&["live","review"].includes(m.scope));
  if(!wanted||wanted.scope===scope){chooser.value=scope;return;}
  busy=true;chooser.disabled=true;
  closePracticeNav();closeOffice();
  scope=wanted.scope;role=wanted.role;officeData=null;clientRecords=[];clientFilter="all";
  const url=new URL(location.href);url.searchParams.set("scope",scope);
  if(view()==="matter")url.hash="matters";
  else if(view()==="manage")url.hash="manage";
  history.replaceState(null,"",url);normalizeRoute();
  const navigationEpoch=epoch+1;
  try{
    await records();
    if(epoch===navigationEpoch&&state?.state==="ready"){
      el("portal-main").focus({preventScroll:true});window.scrollTo({top:0,left:0,behavior:"instant"});
    }
  }catch(err){
    if(epoch===navigationEpoch&&state?.state==="ready"){
      if(err.status===401)signedOut(err.message);else errorScreen(err.message);
    }
  }finally{busy=false;chooser.disabled=false;}
});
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
  const form=e.target;if(!["login-form","publish-form"].includes(form.id))return;
  e.preventDefault();if(busy)return;busy=true;
  const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
  const values=Object.fromEntries(new FormData(form));status("Processing…");
  try{
    if(form.id==="login-form"){await request("auth.password",{email:values.email,password:values.password});form.reset();await load();}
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
  const filter=e.target.closest("[data-client-filter]");
  if(filter&&state?.state==="ready"&&view()==="client"){
    clientFilter=filter.dataset.clientFilter;renderClient();
    content.querySelector('[data-client-filter="'+clientFilter+'"]')?.focus({preventScroll:true});return;
  }
  const officeButton=e.target.closest("[data-office]");
  if(officeButton){if(!busy){try{openOffice(officeButton.dataset.office,officeButton.dataset.id,officeButton);}catch(err){status(err.message,true);}}return;}
  const b=e.target.closest("[data-op],#logout");if(!b||busy)return;
  const op=b.id==="logout"?"logout":b.dataset.op;
  busy=true;b.disabled=true;
  try{
    if(op==="logout"){await request("auth.logout");signedOut();}
    else if(op==="retry")await load();
    else if(op==="refresh")await records();
else if(op==="download"||op==="office-download"){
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
document.querySelector(".skip").addEventListener("click",event=>{
  event.preventDefault();el("portal-main").focus({preventScroll:true});el("portal-main").scrollIntoView({block:"start"});
});
window.addEventListener("hashchange",async()=>{
  if(state?.state==="ready"){
    if(!railNav())closePracticeNav();closeOffice();normalizeRoute();
    const navigationEpoch=epoch+1;
    try{
      await records();
      if(epoch===navigationEpoch&&state?.state==="ready"){
        el("portal-main").focus({preventScroll:true});window.scrollTo({top:0,left:0,behavior:"instant"});
      }
    }catch(e){
      if(epoch!==navigationEpoch||state?.state!=="ready")return;
      if(e.status===401)signedOut(e.message);else errorScreen(e.message);
    }
  }else if(state?.state==="signed_out")signedOut();
});
load();
