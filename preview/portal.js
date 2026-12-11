import {assignmentDesk,clientIds} from "./portal-grants.js";
import {loadPortalConnection} from "/portal-workspace.js";
import {workflowSubmission} from "/portal-workflows.js";
import {searchRows,fileReleaseOptions} from "/portal-resources.js?v=24";
import { officeRoutes,officeTitles,normalizeOffice,renderOffice,formFor } from "/portal-office.js?v=24";
import {refreshButton,switchChevron,releaseIdentity,recipientAccess} from "/portal-ui.js?v=24";
import {uploadDocument,downloadDocument,documentUploadMessage,documentAvailability} from "/portal-transfer.js?v=24";
import {accountPage,recoveryRequestPage,invitationPage,emailPendingPage,passwordSetupPage,invitationReadyPage} from "/portal-account.js?v=24";
import {createRecoveryCopy} from "/portal-backup.js?v=24";
import {createSessionSync} from "/portal-session-sync.js?v=25";
import {mfaPage,mfaCode,normalizeMfaEnrollment} from "/portal-mfa.js?v=26";
const el=id=>document.getElementById(id);
const content=el("portal-content");
const escape=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const fmtDate=v=>{if(!v)return "";const d=new Date(v.length===10?v+"T12:00:00Z":v);return Number.isFinite(+d)?new Intl.DateTimeFormat("en-PH",{day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Manila"}).format(d):""};
const peso=n=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(Number(n)/100);
const intro=(k,t,p)=>'<div class="portal-intro">'+(k?'<p class="eyebrow">'+escape(k)+'</p>':"")+'<h1>'+escape(t)+'</h1>'+(p?'<p>'+escape(p)+'</p>':"")+'</div>';
let sessionGeneration=0;
const request=async(op,fields={})=>{
  const generation=sessionGeneration;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
    const response=await fetch("/api/client-portal",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({op,...fields}),signal:controller.signal});
    const data=await response.json().catch(()=>({}));
    if(generation!==sessionGeneration){
      // Auth responses can set a session or recovery-proof cookie after logout.
      // Clear every obsolete cookie-writing response before a later page load.
      if(response.ok&&["auth.password","invitation.signin","invitation.finish","auth.recovery.finish","auth.callback","auth.recovery.request","invitation.start","auth.mfa.verify","auth.proof.mfa.verify"].includes(op))await logoutSession();
      throw Object.assign(new Error("Your session changed. Sign in again."),{cancelled:true,sessionChanged:true});
    }
    if(!response.ok)throw Object.assign(new Error(data.error||"Could not complete the request. Try again."),{status:response.status,code:data.code});
    return data;
  }catch(err){if(err.name==="AbortError")throw Error("The connection did not respond. Refresh before repeating any record change.");throw err;}
  finally{clearTimeout(timer);}
};
let state=null,scope="",role="",epoch=0,busy=false,officeData=null,publishRequest="",officeForm=null,restoreFocus=null,clientRecords=[],clientFilter="all";
let transfer=null,privateSuspended=false,restoredPage=false,revalidation=null,suspendedFocus=null;
let mfaEnrollment=null,selectedMfaFactor="",mfaEnrollmentBlocked=false;
function clearMfaState(){mfaEnrollment=null;selectedMfaFactor="";mfaEnrollmentBlocked=false;}
const privateUrls=new Set();
const sessionNotice=document.createElement("p");
sessionNotice.className="portal-wrap";sessionNotice.setAttribute("role","status");sessionNotice.hidden=true;
sessionNotice.textContent="Checking your sign-in session…";el("portal-main").before(sessionNotice);
const accessRoutes=new Set(["activate","recover"]);
let accessFlow={state:"idle",flow:null,emailReady:false},invitationMode="existing",invitationToken="",createdInvitationUrl="",accessFresh=false;
const proofFlowActive=()=>!accessFresh&&accessRoutes.has(view())&&["recovery","invitation"].includes(accessFlow.flow)&&["mfa_required","set_password"].includes(accessFlow.state);
const proofMfaActive=()=>proofFlowActive()&&accessFlow.state==="mfa_required";
function clearAccountFlow(){
  invitationToken="";createdInvitationUrl="";invitationMode="existing";accessFresh=false;
  accessFlow={state:"idle",flow:null,emailReady:false};
}
function consumeInvitationLink(){
  const url=new URL(location.href),match=url.hash.match(/^#activate\/([A-Za-z0-9_-]{43})$/);
  if(!match)return false;
  clearAccountFlow();invitationToken=match[1];accessFresh=true;
  url.hash="activate";history.replaceState(null,"",url);
  return true;
}
const view=()=>{const v=location.hash.slice(1).split("/")[0];return v==="assignments"||officeRoutes.has(v)||v==="manage"||v==="account"||accessRoutes.has(v)?v:"client";};
const selected=()=>location.hash.split("/")[1]||"";
const recoveryReturnTo=()=>{
  const explicit=selected();
  if(accessFresh&&["office","client"].includes(explicit))return explicit;
  if(accessFlow.flow==="recovery"&&accessFlow.returnTo)return accessFlow.returnTo==="office"?"office":"client";
  return explicit==="office"?"office":"client";
};
const author=()=>["attorney","review_operator"].includes(role);
const membership=()=>state?.memberships?.find(m=>m.scope===scope);
const recipient=()=>recipientAccess(membership());
function normalizeRoute(){
  let dest=view();
  if((officeRoutes.has(dest)||dest==="manage")&&!author())dest="client";
  if(dest==="client"&&!recipient()&&author())dest="office";
  if(role==="paralegal"&&!accessRoutes.has(dest)&&dest!=="account")dest="assignments";
  if(dest==="assignments"&&role!=="paralegal")dest=author()?"office":"client";
  if(dest!==view())history.replaceState(null,"","#"+dest);
}
function closeOffice(){
  const d=el("office-dialog");if(d?.open)d.close();
  el("office-form").reset();el("office-fields").replaceChildren();
  el("office-dialog-title").textContent="Record";el("office-error").textContent="";
  officeForm=null;createdInvitationUrl="";document.documentElement.classList.remove("office-dialog-open");
  const trigger=restoreFocus;restoreFocus=null;if(trigger?.isConnected)trigger.focus();
}
function openOffice(op,id,trigger){
  if(!author()||!officeData)throw Error("Open authorized office records first.");
  officeForm=formFor(officeData,op,id);restoreFocus=trigger;
  el("office-dialog-title").textContent=officeForm.title;
  el("office-fields").innerHTML=officeForm.body;
  el("office-submit").textContent=officeForm.submit;
  el("office-submit").hidden=false;
  el("office-error").textContent="";
  el("office-dialog").showModal();document.documentElement.classList.add("office-dialog-open");
  el("office-fields").querySelector("input:not([type=hidden]),textarea,select")?.focus();
}
const kindLabel=k=>({update:"Attorney update",milestone:"Confirmed date",fee:"Approved fee",document:"Released document"})[k]||"Update";
const status=(message,error=false)=>{const n=el("portal-message");if(n){n.textContent=message;n.classList.toggle("error",error);}};
const navDialog=el("practice-nav"),navTrigger=el("practice-menu-trigger"),moreTrigger=el("practice-more"),desktopNav=matchMedia("(min-width: 1000px)");
const railNav=()=>desktopNav.matches&&author()&&view()!=="client"&&!accessRoutes.has(view());
let navRestore=null;
function closePracticeNav(restore=false){
  if(navDialog.open)navDialog.close();
  document.documentElement.classList.remove("practice-nav-open");
  for(const trigger of [navTrigger,moreTrigger])trigger.setAttribute("aria-expanded","false");
  if(restore&&!railNav()&&navRestore?.getClientRects().length)navRestore.focus();
  navRestore=null;
}
function syncPracticeNav(){
  if(state?.state!=="ready"||accessRoutes.has(view())){closePracticeNav();return;}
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
  const route=view(),ready=state?.state==="ready"&&!accessRoutes.has(route),isAuthor=ready&&author(),clientView=route==="client"||route==="account"&&!isAuthor;
  document.documentElement.dataset.portalAccess=ready?"private":"public";
  document.documentElement.dataset.portalView=clientView?"client":"office";
  document.title=(ready?(route==="account"?"Account details":clientView?"Your matter updates":route==="manage"?"Client releases":officeTitles[route]||"Private practice"):"Private practice")+" · Practice workspace";
  el("logout").hidden=!ready;
  navTrigger.hidden=!ready;
  el("mobile-practice-nav").hidden=!isAuthor||clientView;
  el("public-profile-link").hidden=ready;
  el("portal-context").hidden=!ready;
  el("portal-context").textContent=role==="paralegal"?"Assigned work":clientView?"Client portal":"Attorney workspace";
  el("practice-office-group").hidden=!isAuthor||clientView;
  el("practice-review-group").hidden=true;
  el("practice-client-group").hidden=!ready||!recipient()||clientView;
  el("practice-scope").hidden=!ready||scope!=="review";
  el("practice-nav-title").textContent=clientView?"Your account":"Your practice";
  el("practice-nav-mode").textContent=role==="paralegal"?"Assigned work":clientView?"Client portal":"Attorney workspace";
  const switcher=el("workspace-switch");
  switcher.hidden=!ready||!isAuthor||!recipient();
  switcher.href=clientView?"#office":"#client";
  switcher.innerHTML=(clientView?"Attorney desk":"Client portal")+' '+switchChevron;
  const account=ready?state.account:null,email=account?.email||"",name=account?.name?.trim()||membership()?.name?.trim()||"";
  el("practice-account").hidden=!ready;
  el("account-name").textContent=ready?(name&&name!==email?name:"Signed-in account"):"";
  el("account-email").textContent=ready?(email||"Account identity unavailable"):"";
  el("account-access").textContent=ready?(role==="paralegal"?"Paralegal access":isAuthor?(recipient()?"Attorney and client access":"Attorney access"):"Client access"):"";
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
  if(privateSuspended)maskPrivateSurfaces();
}
function maskPrivateSurfaces(){
  for(const id of ["portal-main","practice-nav","office-dialog","mobile-practice-nav"]){el(id).hidden=true;el(id).inert=true;}
  sessionNotice.hidden=false;
}
function revealSurfaces(){
  privateSuspended=false;sessionNotice.hidden=true;
  for(const id of ["portal-main","practice-nav","office-dialog","mobile-practice-nav"]){el(id).hidden=false;el(id).inert=false;}
}
function signedOut(message=""){
  if(view()==="account"&&author())history.replaceState(null,"","#office");
  else if(accessRoutes.has(view()))history.replaceState(null,"","#"+(view()==="recover"?recoveryReturnTo():"client"));
  ++epoch;++sessionGeneration;restoredPage=false;revalidation=null;suspendedFocus=null;if(transfer)transfer.cancelled=true;transfer=null;busy=false;publishRequest="";
  for(const url of privateUrls)URL.revokeObjectURL(url);privateUrls.clear();
  restoreFocus=null;closeOffice();clearAccountFlow();clearMfaState();officeData=null;clientRecords=[];clientFilter="all";state={state:"signed_out"};scope="";role="";
  revealSurfaces();nav();
  content.innerHTML=intro(officeRoutes.has(view())||view()==="manage"?"PRIVATE PRACTICE":"CONFIDENTIAL CLIENT ACCESS",officeRoutes.has(view())||view()==="manage"?"Attorney workspace":"Client portal","A private space for your legal matters. Sign in with your approved account.")+
    '<section class="auth-panel"><h2>Sign in</h2><form id="login-form"><label>Email address<input type="email" name="email" autocomplete="username" required maxlength="254"></label><label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="512"></label><button class="primary" type="submit">Sign in</button><output id="portal-message" role="status"></output></form><a class="office-link" href="#recover/'+(officeRoutes.has(view())||view()==="manage"?'office':'client')+'" data-account-start>Forgot your password?</a><p class="fine">Only approved accounts can access private practice records.</p></section>';
  status(message,!!message);
}
function renderMfa(){
  nav();
  content.innerHTML=mfaPage(state,{enrollment:mfaEnrollment,selectedFactor:selectedMfaFactor,enrollmentBlocked:mfaEnrollmentBlocked});
  if(document.visibilityState==="hidden"){privateSuspended=true;maskPrivateSurfaces();}
}
function receiveMfa(received){
  // Validate before retaining anything from a changed account. AAL1 has no
  // practice projection; entering this state removes every private surface.
  mfaPage(received);
  const sameAccount=state?.state==="mfa_required"&&state.account?.email===received.account.email;
  const heldInvitation=!sameAccount&&view()==="activate"?invitationToken:"";
  if(!sameAccount)signedOut();
  if(heldInvitation){invitationToken=heldInvitation;accessFresh=true;history.replaceState(null,"","#activate");}
  if(received.mfa.stage!=="enroll"||mfaEnrollment?.factorId!==received.mfa.pendingFactorId)mfaEnrollment=null;
  state={state:"mfa_required",account:{email:received.account.email},mfa:{stage:received.mfa.stage,factors:received.mfa.factors||[],...(received.mfa.pendingFactorId?{pendingFactorId:received.mfa.pendingFactorId}:{})}};
  renderMfa();
}
function suspendSession({discard=false}={}){
  if(!["ready","mfa_required"].includes(state?.state)&&!proofFlowActive())return;
  if(discard){
    const proofRoute=proofFlowActive()?(accessFlow.flow==="recovery"?"recover/"+recoveryReturnTo():"activate"):"";
    signedOut();if(proofRoute)history.replaceState(null,"","#"+proofRoute);restoredPage=true;return;
  }
  if(!privateSuspended)suspendedFocus=document.activeElement;
  privateSuspended=true;maskPrivateSurfaces();
}
function revalidateSession({restored=false}={}){
  if(revalidation)return revalidation;
  if(restoredPage){restoredPage=false;return load();}
  if(proofFlowActive())return revalidateProof();
  if(!["ready","mfa_required"].includes(state?.state))return;
  suspendSession();
  const generation=sessionGeneration,previousState=state.state,identity=JSON.stringify([state.account,state.memberships]),mfaAccount=state.account?.email;
  revalidation=(async()=>{
    try{
      const received=await request("state");
      if(generation!==sessionGeneration)return;
      if(received.state==="mfa_required"){
        if(previousState!=="mfa_required"||received.account?.email!==mfaAccount||restored){
          receiveMfa(received);
        }else{
          const changed=JSON.stringify(state.mfa)!==JSON.stringify(received.mfa);
          if(changed)receiveMfa(received);else state=received;
        }
        if(document.visibilityState!=="hidden"){
          const focus=suspendedFocus;suspendedFocus=null;revealSurfaces();nav();
          if(focus?.isConnected&&focus.getClientRects().length)focus.focus({preventScroll:true});
        }
        return;
      }
      if(received.state!=="ready"){signedOut("Your session ended. Sign in again.");return;}
      if(!restored&&previousState==="mfa_required"&&received.account?.email===mfaAccount){
        // The verification cookie may arrive before its response body. A
        // foreground check that already proves AAL2 must not invalidate that
        // same in-flight verification and trigger stale-cookie sign-out.
        clearMfaState();content.innerHTML=intro("TWO-STEP VERIFICATION","Opening your workspace","Checking your approved access…");
        sessionSync.publish("changed");await load();return;
      }
      if(restored||previousState!=="ready"||JSON.stringify([received.account,received.memberships])!==identity){
        signedOut();await load();return;
      }
      state=received;
      if(document.visibilityState!=="hidden"){
        const focus=suspendedFocus;suspendedFocus=null;revealSurfaces();nav();
        if(focus?.isConnected&&focus.getClientRects().length)focus.focus({preventScroll:true});
      }
    }catch(error){if(generation===sessionGeneration)signedOut(error.status===401?"Your session ended. Sign in again.":"Your session could not be verified. Sign in again.");}
    finally{if(generation===sessionGeneration)revalidation=null;}
  })();
  return revalidation;
}
function revalidateProof(){
  suspendSession();
  const generation=sessionGeneration,route=view(),identity=JSON.stringify([accessFlow.flow,accessFlow.email,accessFlow.returnTo]);
  const phase=JSON.stringify([accessFlow.state,accessFlow.mfa]);
  revalidation=(async()=>{
    try{
      const received=await request("auth.flow");
      if(generation!==sessionGeneration||view()!==route)return;
      if(!["mfa_required","set_password"].includes(received.state)||JSON.stringify([received.flow,received.email,received.returnTo])!==identity){
        signedOut("Your email verification ended. Reopen your invitation or request a new recovery email.");return;
      }
      accessFlow=received;
      if(JSON.stringify([received.state,received.mfa])!==phase)renderAccessFlow();
      if(document.visibilityState!=="hidden"){
        const focus=suspendedFocus;suspendedFocus=null;revealSurfaces();nav();
        if(focus?.isConnected&&focus.getClientRects().length)focus.focus({preventScroll:true});
      }
    }catch(error){if(generation===sessionGeneration)signedOut("Your email verification could not be checked. Reopen your invitation or request a new recovery email.");}
    finally{if(generation===sessionGeneration)revalidation=null;}
  })();
  return revalidation;
}
const sessionSync=createSessionSync({
  invalidate(kind){const wasPrivate=["ready","mfa_required"].includes(state?.state)||proofFlowActive();signedOut(kind==="logout"?"You signed out in another tab.":"Your account changed in another tab. Sign in to continue.");if(kind==="changed"&&wasPrivate)void load();},
  suspend:suspendSession,revalidate:revalidateSession,
});
function downloadBlob(blob,name){
  const url=URL.createObjectURL(blob);privateUrls.add(url);
  const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>{URL.revokeObjectURL(url);privateUrls.delete(url);},30000);
}
async function logoutSession(operation="auth.logout"){
  signedOut();sessionSync.publish("logout");
  const generation=sessionGeneration,form=el("login-form");
  busy=true;for(const input of form.elements)input.disabled=true;status("Signing out…");
  try{
    const result=await request(operation);
    if(generation!==sessionGeneration)return;
    if(result.state!=="signed_out")throw Error("Sign-out was interrupted.");
    sessionSync.publish("logout");
    if(result.remoteRevocation==="unconfirmed"){
      status("Signed out on this device. The server could not confirm that your session ended. Contact your practice administrator if you suspect another person has access.",true);
    }else status("Signed out.");
  }catch(error){
    if(generation!==sessionGeneration)return;
    status("Your private records are hidden, but sign-out could not be confirmed. Retry sign out before leaving this device.",true);
    const retry=document.createElement("button");retry.type="button";retry.className="secondary";retry.dataset.op="logout";retry.textContent="Retry sign out";
    form.after(retry);
  }finally{
    if(generation===sessionGeneration){busy=false;for(const input of form.elements)input.disabled=false;}
  }
}
const notice=()=>scope==="review"?'<p class="scope-note"><span aria-hidden="true">•</span> Review workspace · fictional records</p>':'<p class="scope-note scope-live"><span aria-hidden="true">•</span> Live practice</p>';
function errorScreen(message){
  content.innerHTML=intro("PRACTICE ACCESS",officeRoutes.has(view())||view()==="manage"?"Attorney workspace":"Client portal","Refresh your records before repeating any interrupted change.")+'<section class="auth-panel"><h2>Access could not be completed</h2><p>'+escape(message)+'</p><button class="primary" data-op="retry">Retry</button><output id="portal-message" role="status"></output>'+(state?.state==="mfa_required"?'<button type="button" class="text-button mfa-cancel" data-mfa-action="cancel">Cancel and sign out</button>':'')+'</section>';
}
function renderAccessFlow(){
  if(state?.state==="mfa_required"){renderMfa();return;}
  nav();
  if(proofMfaActive())content.innerHTML=mfaPage(accessFlow,{selectedFactor:selectedMfaFactor});
  else if(!accessFresh&&accessFlow.state==="set_password")content.innerHTML=passwordSetupPage(accessFlow);
  else if(!accessFresh&&accessFlow.state==="email_requested")content.innerHTML=emailPendingPage(accessFlow);
  else if(view()==="recover")content.innerHTML=recoveryRequestPage({email:state?.account?.email||accessFlow.email||"",emailReady:accessFlow.emailReady,returnTo:recoveryReturnTo()});
  else content.innerHTML=invitationPage({available:!!invitationToken,emailReady:accessFlow.emailReady,mode:invitationMode,email:accessFresh?"":accessFlow.email||""});
  if(proofFlowActive()&&document.visibilityState==="hidden"){privateSuspended=true;maskPrivateSurfaces();}
}
async function loadAccessFlow(token=++epoch){
  if(state?.state==="mfa_required"){renderMfa();return;}
  const route=view();
  nav();content.innerHTML=intro("PRIVATE PRACTICE","Account access","Checking your verification step…");
  try{const result=await request("auth.flow");if(token!==epoch||view()!==route)return;accessFlow=result;renderAccessFlow();}
  catch(error){if(token===epoch&&view()===route)errorScreen(error.message);}
}
function afterAccountSignIn(result={},returnTo="client"){
  clearAccountFlow();
  sessionSync.publish("changed");
  const url=new URL(location.href);url.hash=returnTo==="office"?"office":"client";
  if(["live","review"].includes(result.scope))url.searchParams.set("scope",result.scope);
  history.replaceState(null,"",url);return load();
}
async function load(){
  const token=++epoch;
  try{
    const received=await request("state");
    if(token!==epoch)return;
    if(received.state==="mfa_required"){receiveMfa(received);return;}
    clearMfaState();
    state=received;
    if(accessRoutes.has(view())){await loadAccessFlow(token);return;}
    if(state.state==="signed_out"){signedOut();return;}
    if(state.state!=="ready"||!state.memberships?.length)throw Error("No approved account access.");
    if(document.visibilityState!=="hidden")revealSurfaces();else{privateSuspended=true;maskPrivateSurfaces();}
    const requested=new URL(location.href).searchParams.get("scope")||scope;
    const wanted=state.memberships.find(m=>m.scope===requested)||state.memberships.find(m=>m.scope==="live")||state.memberships[0];
    scope=wanted.scope;role=wanted.role;normalizeRoute();nav();
    await records(token);
  }catch(e){if(token!==epoch)return;if(e.status===401)signedOut(e.message);else errorScreen(e.message);}
}
function item(x){
  const identity=releaseIdentity(x,kindLabel(x.kind));
  const security=x.kind==="document"?documentAvailability(x):null,description="released-document-status-"+x.id;
  return '<article class="release-row"><div class="release-marker">'+escape(identity.marker)+'</div><div>'+(identity.matter?'<p class="matter-label">'+escape(identity.matter)+'</p>':'')+'<h3>'+escape(identity.heading)+'</h3>'+
    (x.date?'<p class="date">'+escape(fmtDate(x.date))+'</p>':"")+'<p class="release-body">'+escape(x.body)+'</p>'+
    (x.kind==="fee"&&Array.isArray(x.rows)?'<dl class="fee-lines">'+x.rows.map(r=>'<div><dt>'+escape(r.category)+'</dt><dd>'+escape(peso(r.centavos))+'</dd></div>').join("")+'</dl>':"")+
    '<div class="release-foot"><small>Released '+escape(fmtDate(x.created_at))+'</small>'+
    (security?(security.canDownload?'<button type="button" class="secondary" data-op="download" data-id="'+escape(x.id)+'">Download document</button>':'<button type="button" class="secondary" disabled aria-disabled="true" aria-describedby="'+escape(description)+'">Download document</button>'):"")+'</div>'+(security&&!security.canDownload?'<p id="'+escape(description)+'" class="office-form-note">'+escape(security.label)+'. '+escape(security.message)+'</p>':"")+'</div></article>';
}
async function records(token=++epoch){
  if(state?.state!=="ready")return;
  const route=view(),managing=route==="manage",isOffice=officeRoutes.has(route);
  nav();
  if(route==="account"){officeData=null;content.innerHTML=accountPage(state.account,author()?"office":"client");return;}
  if(accessRoutes.has(route)){await loadAccessFlow(token);return;}
  content.innerHTML=intro("",isOffice?officeTitles[route]:managing?"Client releases":"Your matter updates","")+notice()+'<div class="records-loading" role="status"><span class="loading-line"></span><span class="loading-line short"></span><p>Retrieving your records…</p></div>';
  if(route==="assignments"){
    const {result}=await request("matter.access",{scope,action:"assignments",payload:{}});
    if(token===epoch)content.innerHTML=assignmentDesk(result);
    return;
  }
  if(isOffice){
    const {result}=await request(route==="matter"?"office.detail":"office",{scope,...(route==="matter"?{id:selected()}: {})});if(token!==epoch)return;
    officeData=normalizeOffice(result);
    if(route==="matter"){
      try{const reply=await request("office.workflow",{scope,action:"read",payload:{caseId:selected()}});if(token!==epoch)return;officeData.workflow=reply.result;}
      catch{if(token!==epoch)return;officeData.workflowUnavailable=true;}
      if(officeData.cases[0]?.staff_role){
        const grants=await request("matter.access",{scope,action:"list",payload:{caseId:selected()}});
        if(token!==epoch)return;officeData.grants=grants.result;
      }
      if(officeData.cases[0]?.staff_role!=="lawyer")try{const invites=await request("invitation.list",{scope,caseId:selected()});if(token!==epoch)return;officeData.invitations=Array.isArray(invites.result)?invites.result:[];}
      catch(error){if(token!==epoch)return;officeData.invitationError=error.message;}
    }
    content.innerHTML=renderOffice(officeData,route,selected(),notice());
    if(route==="workspace") void loadPortalConnection(el("google-connection"));
    return;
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
    '<div class="release-list">'+(list.length?list.map(item).join(""):'<div class="client-empty"><span class="empty-rule" aria-hidden="true"></span><h3>'+(!rows.length?'No updates shared yet.':clientFilter==='all'?'Everything shared is above.':clientFilter==='documents'?'No documents have been released.':'No updates in this view.')+'</h3><p>'+(!rows.length?'Your approved updates, dates, and documents will appear here when counsel shares them.':clientFilter==='all'?'Any further updates and documents will appear here when counsel releases them.':'Choose All records to see the other records shared with you.')+'</p></div>')+'</div></section><p class="client-privacy">Only records approved for your account appear here.</p><output id="portal-message" role="status"></output>';
}

function manage(data){
  const recipients=Array.isArray(data?.recipients)?data.recipients:[];
  const releases=Array.isArray(data?.releases)?data.releases:[];
  const cases=officeData.cases.filter(c=>c.stage==="engaged"&&clientIds(c).some(id=>recipients.some(r=>r.id===id)));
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
  const available=(officeData?.recipients||[]).filter(x=>clientIds(c).includes(x.id));
  const caption=el("release-recipient");if(caption){
    const previous=caption.querySelector("select")?.value;
    caption.innerHTML=available.length?'<label>Authorized recipient<select name="recipient" required>'+ (available.length>1?'<option value="">Choose recipient</option>':'')+available.map(r=>'<option value="'+escape(r.id)+'">'+escape(r.name)+'</option>').join("")+'</select></label>':"Choose a matter with an authorized recipient.";
    if(previous && available.some(r=>r.id===previous))caption.querySelector("select").value=previous;
  }
  const work=officeData?.work.filter(x=>x.case_id===c?.id&&x.state==="confirmed"&&x.kind!=="task")||[];
  const files=officeData?.files.filter(x=>x.case_id===c?.id)||[];
  box.innerHTML=kind==="milestone"?'<label>Confirmed docket item<select aria-label="Confirmed docket item" name="workId" required><option value="">Choose confirmed date</option>'+work.map(w=>'<option value="'+escape(w.id)+'">'+escape(fmtDate(w.due)+" · "+w.label)+'</option>').join("")+'</select></label>':kind==="fee"?'<label>Approved amount (PHP)<input name="amount" inputmode="decimal" pattern="[0-9]+(\\.[0-9]{1,2})?" required></label>':kind==="document"?'<label>Approved document text<textarea name="documentText" rows="7" maxlength="100000" required></textarea></label>':kind==="file"?'<label>Approved uploaded document<select aria-label="Approved uploaded document" name="fileId" required><option value="">Choose exact file</option>'+fileReleaseOptions(files)+'</select></label><p class="office-form-note">Choose a cleared PDF. Uploaded images stay private until you upload and approve a PDF version.</p>':"";
}
document.addEventListener("change",e=>{if(["release-kind","release-case"].includes(e.target.id))fields();});
el("workspace-scope").addEventListener("change",async e=>{
  const chooser=e.target;
  if(busy||state?.state!=="ready"){chooser.value=scope;return;}
  const wanted=state.memberships.find(m=>m.scope===chooser.value&&["live","review"].includes(m.scope));
  if(!wanted||wanted.scope===scope){chooser.value=scope;return;}
  const operationSession=sessionGeneration;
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
  }finally{if(operationSession===sessionGeneration)busy=false;chooser.disabled=false;}
});
function cancelOffice(){
  if(transfer?.kind==="upload"){transfer.cancelled=true;el("office-error").textContent="Stopping the transfer…";return;}
  if(!busy)closeOffice();
}
el("office-dialog").addEventListener("cancel",e=>{e.preventDefault();cancelOffice();});
el("office-dialog").addEventListener("click",e=>{if(e.target===el("office-dialog")&&!busy){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeOffice();}});
el("office-cancel").addEventListener("click",cancelOffice);
el("office-form").addEventListener("submit",async e=>{
  e.preventDefault();if(busy||!officeForm)return;busy=true;
  const submit=el("office-submit"),error=el("office-error");submit.disabled=true;error.textContent="Saving…";
  const operationSession=sessionGeneration;
  const form=officeForm,payload=Object.fromEntries(new FormData(e.target)),formScope=scope;
  let formEpoch=epoch,uploadResult=null;
  try{
    if(form.action==="access.grant"||form.action==="access.revoke"){
      await request("matter.access",{scope:formScope,action:form.action.slice(7),payload:{...payload,confirmed:e.target.elements.confirmed.checked}});
    }else if(form.action==="invitation.create"){
      const {result}=await request("invitation.create",{scope:formScope,caseId:payload.caseId,email:payload.email,requestId:payload.id,confirmed:e.target.elements.confirmed.checked});
      if(epoch!==formEpoch)return;
      const url=new URL(result.url);
      if(url.origin!==location.origin||!/^#activate\/[A-Za-z0-9_-]{43}$/.test(url.hash))throw Error("The invitation link could not be verified.");
      createdInvitationUrl=url.href;officeForm=null;
      el("office-fields").innerHTML=invitationReadyPage(result);el("office-submit").hidden=true;error.textContent="";
      return;
    }else if(form.action.startsWith("workflow.")){
      await request("office.workflow",{scope:formScope,...workflowSubmission(form.action,payload)});
    }else if(form.action==="case.backup"){
      if(payload.passphrase!==payload.confirmation)throw Error("The recovery passphrases do not match.");
      if(payload.passphrase.trim().length<12)throw Error("Use a recovery passphrase of at least 12 characters.");
      const active={kind:"upload",cancelled:false};transfer=active;
      const result=await createRecoveryCopy({scope:formScope,id:payload.caseId,passphrase:payload.passphrase,request,shouldCancel:()=>active.cancelled||epoch!==formEpoch,onProgress:progress=>{
        if(epoch===formEpoch)error.textContent=progress.phase+(progress.total?" · "+Math.round(progress.done/progress.total*100)+"%":"");
      }});
      payload.passphrase="";payload.confirmation="";e.target.reset();
      if(epoch!==formEpoch||active.cancelled)return;
      downloadBlob(result.blob,result.name);
      closeOffice();status("Encrypted recovery copy downloaded. Keep its passphrase separately.");return;
    }else if(form.action==="file.add"){
      const active={kind:"upload",cancelled:false};transfer=active;
      uploadResult=await uploadDocument({file:payload.file,id:payload.id,caseId:payload.caseId,scope:formScope,request,shouldCancel:()=>active.cancelled||epoch!==formEpoch,onProgress:progress=>{
        if(epoch!==formEpoch)return;
        error.textContent=progress.phase+" · "+Math.round(progress.done/progress.total*100)+"%";
        const meter=el("document-transfer-progress");if(meter){meter.hidden=false;meter.max=progress.total;meter.value=progress.done;}
      }});
    }else await request(form.resource?"office.resource":"office.action",{scope:formScope,action:form.action,payload});
    if(epoch===formEpoch){
      closeOffice();formEpoch=++epoch;await records(formEpoch);
      if(epoch===formEpoch)status(form.action==="file.add"?documentUploadMessage(uploadResult):"Record saved.");
    }
  }catch(err){
    if(epoch!==formEpoch)return;
    if(err.cancelled){closeOffice();status(form.action==="case.backup"?"Recovery copy cancelled.":"Upload cancelled.");}
    else if(err.status===401)signedOut(err.message);else if(el("office-dialog").open)error.textContent=err.message;else errorScreen(err.message);
  }
  finally{if(operationSession===sessionGeneration){transfer=null;busy=false;}submit.disabled=false;}
});
document.addEventListener("submit",async e=>{
  const form=e.target;if(!["login-form","publish-form"].includes(form.id))return;
  e.preventDefault();if(busy)return;busy=true;
  const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
  const operationSession=sessionGeneration,formEpoch=epoch;
  const values=Object.fromEntries(new FormData(form));status("Processing…");
  try{
    if(form.id==="login-form"){await request("auth.password",{email:values.email,password:values.password});form.reset();if(operationSession!==sessionGeneration||formEpoch!==epoch||!form.isConnected)return;clearAccountFlow();sessionSync.publish("changed");await load();}
    else{
      const c=officeData?.cases.find(x=>x.id===values.caseId);
      if(!clientIds(c).includes(values.recipient))throw Error("Choose an engaged matter with an authorized recipient.");
      const publication=await request("publish",{scope,...values,kind:values.kind==="file"?"document":values.kind,recipient:values.recipient,requestId:publishRequest,confirmed:form.elements.confirmed.checked});
      if(operationSession!==sessionGeneration||formEpoch!==epoch)return;
      if(publication.state==="awaiting_scan"){
        status("PDF saved privately for its security check. Submit this approval again when the scan clears.");
        return;
      }
      await records();status("Release published and saved.");
    }
  }catch(err){if(operationSession!==sessionGeneration)return;if(err.status===401&&form.id!=="login-form")signedOut(err.message);else status(err.message,true);}
  finally{values.password="";if(operationSession===sessionGeneration)busy=false;if(button?.isConnected)button.disabled=false;}
});
document.addEventListener("submit",async event=>{
  const form=event.target;if(form.dataset.mfaForm!=="verify")return;
  const proof=form.dataset.mfaContext==="proof";
  event.preventDefault();if(busy||(proof?!proofMfaActive():state?.state!=="mfa_required"))return;
  let code;
  try{code=mfaCode(form.elements.code.value);}catch(error){status(error.message,true);return;}
  const operationSession=sessionGeneration,account=proof?accessFlow.email:state.account.email,flow=proof?accessFlow.flow:null;
  const current=()=>operationSession===sessionGeneration&&(proof?proofMfaActive()&&accessFlow.email===account&&accessFlow.flow===flow:state?.state==="mfa_required"&&state.account.email===account);
  const factorId=form.elements.factorId.value;selectedMfaFactor=factorId;
  busy=true;for(const input of form.elements)input.disabled=true;status("Verifying your authenticator…");
  try{
    const result=await request(proof?"auth.proof.mfa.verify":"auth.mfa.verify",{factorId,code});code="";form.elements.code.value="";
    if(!current())return;
    if(proof){
      if(result.state!=="set_password"||result.email!==account||result.flow!==flow)throw Error("Your email verification changed. Check its current step before continuing.");
      accessFlow={...result,emailReady:accessFlow.emailReady};selectedMfaFactor="";renderAccessFlow();return;
    }
    clearMfaState();content.innerHTML=intro("TWO-STEP VERIFICATION","Opening your workspace","Checking your approved access…");
    sessionSync.publish("changed");await load();
  }catch(error){if(current())await reconcileMfa(error,current,proof);}
  finally{
    code="";if(form.elements.code)form.elements.code.value="";
    if(operationSession===sessionGeneration){busy=false;for(const input of el("mfa-form")?.elements||[])input.disabled=false;}
  }
});
async function reconcileMfa(error,current,proof=false){
  if([401,403].includes(error.status)){signedOut(proof?"Your email verification ended. Reopen your invitation or request a new recovery email.":"Your sign-in session ended. Sign in again to continue.");return;}
  try{
    // Resolve uncertain verification/enrollment outcomes before offering another
    // attempt. No QR or key is ever recovered from a cookie or browser storage.
    const received=await request(proof?"auth.flow":"state");if(!current())return;
    if(proof){
      if(!["mfa_required","set_password"].includes(received.state)||received.email!==accessFlow.email||received.flow!==accessFlow.flow){signedOut("Your email verification ended. Reopen your invitation or request a new recovery email.");return;}
      accessFlow=received;renderAccessFlow();if(received.state==="mfa_required")status(error.message,true);return;
    }
    if(received.state==="ready"){
      clearMfaState();sessionSync.publish("changed");await load();return;
    }
    if(received.state!=="mfa_required"){signedOut("Your sign-in session ended. Sign in again to continue.");return;}
    receiveMfa(received);
    if(error.code==="MFA_TOO_MANY_FACTORS"){mfaEnrollment=null;mfaEnrollmentBlocked=true;renderMfa();}
    status(error.message,true);
  }catch(verificationError){if(current())signedOut(proof?"Your email verification could not be checked. Reopen your invitation or request a new recovery email.":"Your authenticator step could not be verified. Sign in again to continue.");}
}
document.addEventListener("click",async event=>{
  const button=event.target.closest("[data-mfa-action]");if(!button)return;
  if(button.dataset.mfaAction==="cancel"){await logoutSession("auth.mfa.cancel");return;}
  if(busy||state?.state!=="mfa_required"||state.mfa.stage!=="enroll"||mfaEnrollmentBlocked)return;
  const operationSession=sessionGeneration,account=state.account.email,current=()=>operationSession===sessionGeneration&&state?.state==="mfa_required"&&state.account.email===account;
  busy=true;button.disabled=true;status("Preparing your private setup key…");
  try{
    const restartFactorId=state.mfa.pendingFactorId;
    const result=await request("auth.mfa.enroll",restartFactorId?{restartFactorId}:{});
    if(!current())return;
    const enrollment=normalizeMfaEnrollment(result);
    if(result.account?.email!==account||result.mfa?.stage!=="enroll"||result.mfa.pendingFactorId!==enrollment.factorId)throw Error("Your authenticator setup changed. Check the current step before continuing.");
    receiveMfa(result);mfaEnrollment=enrollment;renderMfa();el("mfa-add-title")?.scrollIntoView({block:"nearest"});
  }catch(error){if(current())await reconcileMfa(error,current);}
  finally{if(operationSession===sessionGeneration){busy=false;const action=content.querySelector('[data-mfa-action="enroll"]');if(action)action.disabled=false;}}
});
document.addEventListener("submit",async event=>{
  const form=event.target,kind=form.dataset.accountForm;if(!kind)return;
  event.preventDefault();if(busy||form.dataset.accountBlocked==="true")return;busy=true;
  const operationSession=sessionGeneration,formEpoch=epoch,formRoute=view(),current=()=>epoch===formEpoch&&view()===formRoute&&form.isConnected;
  let passwordAttempted=false;
  const button=form.querySelector('[type="submit"]'),values=Object.fromEntries(new FormData(form));button.disabled=true;status("Processing…");
  try{
    if(kind==="profile"){
      await request("profile.save",{displayName:values.displayName});if(!current())return;
      const nextEpoch=epoch+1;await load();if(epoch===nextEpoch&&view()===formRoute)status("Your name is saved.");
    }else if(kind==="recovery"){
      const result=await request("auth.recovery.request",{email:values.email,returnTo:recoveryReturnTo()});if(!current())return;
      accessFlow={...result,email:values.email,emailReady:true};accessFresh=false;renderAccessFlow();
    }else if(kind==="invitation"){
      if(!invitationToken)throw Error("Reopen the original invitation link to continue.");
      const common={token:invitationToken,email:values.email,consent:form.elements.consent.checked};
      if(form.dataset.mode==="existing"){
        const result=await request("invitation.signin",{...common,password:values.password,displayName:values.displayName});form.reset();if(!current())return;await afterAccountSignIn(result);
      }else{
        const result=await request("invitation.start",common);if(!current())return;
        accessFlow={...result,email:values.email,emailReady:true};accessFresh=false;renderAccessFlow();
      }
    }else if(kind==="password"){
      if(values.password!==values.confirmation)throw Error("The passwords do not match.");
      const invited=form.dataset.flow==="invitation",returnTo=invited?"client":recoveryReturnTo();
      passwordAttempted=true;
      const result=await request(invited?"invitation.finish":"auth.recovery.finish",{password:values.password,...(invited?{displayName:values.displayName,consent:form.elements.consent.checked}:{})});
      form.reset();if(!current())return;await afterAccountSignIn(result,returnTo);
    }
  }catch(error){
    if(!current())return;
    if(kind==="password"&&error.code==="AUTH_PROOF_MFA_REQUIRED"){
      form.reset();
      try{
        const received=await request("auth.flow");if(!current())return;
        if(!["mfa_required","set_password"].includes(received.state)||received.flow!==accessFlow.flow||received.email!==accessFlow.email){
          signedOut("Your email verification changed. Reopen your invitation or request a new recovery email.");return;
        }
        accessFlow=received;accessFresh=false;renderAccessFlow();
        status(received.state==="mfa_required"?"Confirm your existing authenticator before changing your password.":"Your verification is current. Enter your new password.");
      }catch(verificationError){if(current())signedOut("Your email verification could not be checked. Reopen your invitation or request a new recovery email.");}
      return;
    }
    status(error.message,true);
    if(kind==="password"&&passwordAttempted&&error.status!==400){
      form.reset();form.dataset.accountBlocked="true";button.hidden=true;button.disabled=true;
      if(!["PASSWORD_UPDATE_UNCERTAIN","PASSWORD_SIGNIN_REQUIRED"].includes(error.code))status(
        [401,403].includes(error.status)?"This verification can no longer complete the change. Try signing in with your chosen password or start fresh verification.":
        "The password change could not be confirmed. Try signing in with the password you just chose. If it is rejected, start fresh verification.",true);
      const next=document.createElement("p");next.className="auth-note";
      next.innerHTML=form.dataset.flow==="invitation"?
        'Reopen the original invitation and choose “I have an account” with your chosen password. If that password is rejected, verify your email again from that invitation. <a class="office-link" href="#client">Sign in</a>':
        '<a class="office-link" href="#'+recoveryReturnTo()+'">Sign in</a> · <a class="office-link" href="#recover/'+recoveryReturnTo()+'" data-account-start>Start a new recovery request</a>';
      form.append(next);
    }
  }finally{
    if(operationSession===sessionGeneration)busy=false;if(button.isConnected&&form.dataset.accountBlocked!=="true")button.disabled=false;
    if(!form.isConnected){for(const name of ["password","confirmation"])if(form.elements[name])form.elements[name].value="";}
    values.password="";values.confirmation="";
  }
});
document.addEventListener("click",async event=>{
  const start=event.target.closest("[data-account-start]");
  if(start){
    event.preventDefault();if(busy||state?.state==="mfa_required")return;accessFresh=true;
    const url=new URL(location.href);url.hash=start.getAttribute("href").slice(1);history.replaceState(null,"",url);
    closePracticeNav();await loadAccessFlow();el("portal-main").focus({preventScroll:true});return;
  }
  const mode=event.target.closest("[data-account-mode]");
  if(mode&&!busy){invitationMode=mode.dataset.accountMode;accessFresh=true;renderAccessFlow();content.querySelector('[data-account-mode="'+invitationMode+'"]')?.focus();}
});
document.addEventListener("click",async e=>{
  const workflowButton=e.target.closest("[data-assigned-workflow]");
  if(workflowButton && role==="paralegal" && view()==="assignments"){
    const target=workflowButton.parentElement.querySelector("[data-assigned-steps]");
    if(workflowButton.getAttribute("aria-expanded")==="true"){
      target.replaceChildren();workflowButton.setAttribute("aria-expanded","false");workflowButton.textContent="View workflow";return;
    }
    const token=epoch;workflowButton.disabled=true;
    try{
      const {result}=await request("office.workflow",{scope,action:"read",payload:{caseId:workflowButton.dataset.assignedWorkflow}});
      if(token!==epoch||!workflowButton.isConnected)return;
      const current=result.current;
      if(current){
        const heading=document.createElement("p");heading.textContent=current.title+" · v"+current.revision;
        const steps=document.createElement("ol");for(const text of current.steps){const li=document.createElement("li");li.textContent=text;steps.append(li);}
        target.replaceChildren(heading,steps);
      }else target.textContent="No workflow version has been assigned.";
      workflowButton.textContent="Hide workflow";workflowButton.setAttribute("aria-expanded","true");
    }catch(error){if(token===epoch&&workflowButton.isConnected)target.textContent=error.message;}
    finally{if(workflowButton.isConnected)workflowButton.disabled=false;}
    return;
  }
  const cancelDownload=e.target.closest('[data-op="cancel-download"]');
  if(cancelDownload&&transfer?.kind==="download"){transfer.cancelled=true;cancelDownload.disabled=true;cancelDownload.textContent="Stopping…";return;}
  const filter=e.target.closest("[data-client-filter]");
  if(filter&&state?.state==="ready"&&view()==="client"){
    clientFilter=filter.dataset.clientFilter;renderClient();
    content.querySelector('[data-client-filter="'+clientFilter+'"]')?.focus({preventScroll:true});return;
  }
  const officeButton=e.target.closest("[data-office]");
  if(officeButton){if(!busy){try{openOffice(officeButton.dataset.office,officeButton.dataset.id,officeButton);}catch(err){status(err.message,true);}}return;}
  const b=e.target.closest("[data-op],#logout");if(!b)return;
  const op=b.id==="logout"?"logout":b.dataset.op;
  if(op==="logout"){await logoutSession();return;}
  if(busy)return;
  const operationSession=sessionGeneration;
  busy=true;b.disabled=true;
  const originalButton=b.innerHTML,operationScope=scope;
  let operationEpoch=epoch;
  const refreshCurrent=async()=>{
    if(epoch!==operationEpoch)return false;
    operationEpoch=++epoch;await records(operationEpoch);
    return epoch===operationEpoch;
  };
  try{
    if(op==="copy-invitation"){
      if(!createdInvitationUrl)throw Error("Create a new invitation to copy its link.");
      await navigator.clipboard.writeText(createdInvitationUrl);el("office-error").textContent="Private invitation copied. Share it only with the intended recipient.";
    }else if(op==="open-invitation"){
      if(!createdInvitationUrl)throw Error("Create a new invitation to open its link.");
      window.open(createdInvitationUrl,"_blank","noopener,noreferrer");
    }else if(op==="invitation-revoke"){
      if(!confirm("Revoke this unused invitation? A new invitation can be created if needed."))return;
      const result=await request("invitation.revoke",{scope:operationScope,id:b.dataset.id,confirmed:true});
      if(await refreshCurrent())status(result.ok===true?"Invitation revoked.":"The invitation was already accepted, revoked or unavailable. Current access is shown above.");
    }
    else if(op==="retry")await load();
    else if(op==="refresh")await refreshCurrent();
else if(op==="download"||op==="office-download"){
      const active={kind:"download",cancelled:false};transfer=active;
      b.dataset.op="cancel-download";b.disabled=false;b.textContent="Cancel download";
      const {result}=await request(op==="download"?"document":"office.file",{scope:operationScope,id:b.dataset.id});
      const {blob,name}=await downloadDocument({descriptor:result,op:op==="download"?"document.part":"office.file.part",scope:operationScope,id:b.dataset.id,request,shouldCancel:()=>active.cancelled||epoch!==operationEpoch,onProgress:progress=>{
        if(epoch!==operationEpoch)return;
        b.textContent="Cancel download · "+Math.round(progress.done/progress.total*100)+"%";
        status(progress.phase+"…");
      }});
      if(active.cancelled||epoch!==operationEpoch)return;
      downloadBlob(blob,name);status("Document downloaded.");
    }else if(op==="google-remove"){
      const link=officeData?.links.find(x=>x.id===b.dataset.id);
      if(!link||!confirm("Remove this reference? The original Google file is unchanged."))return;
      await request("office.resource",{scope:operationScope,action:"google.remove",payload:{id:link.id,caseId:link.case_id}});
      if(await refreshCurrent())status("Reference removed.");
    }else if(op==="matter-search"||op==="conflict-search"){
      const conflict=op==="conflict-search",target=el(conflict?"conflict-results":"matter-results");
      if(!target)return;
      target.textContent="Searching…";
      try{
        const term=el(conflict?"conflict-term":"matter-term").value.trim();
        if(term.length<2)throw Error("Enter at least two characters.");
        const {result}=await request("office.search",{scope,term,exclude:conflict?b.dataset.id:null});
        if(epoch===operationEpoch)target.innerHTML=searchRows(result,conflict);
      }catch(err){if(epoch===operationEpoch)target.textContent=err.message;}
    }else if(op==="revoke"){
      if(!confirm("Revoke this release? The recipient will no longer be able to access it."))return;
      await request("revoke",{scope:operationScope,id:b.dataset.id,confirmed:true});
      if(await refreshCurrent())status("Release revoked.");
    }
  }catch(err){if(epoch!==operationEpoch)return;if(err.cancelled)status("Download cancelled.");else if(err.status===401)signedOut(err.message);else{status(err.message,true);if(!el("portal-message"))errorScreen(err.message);}}
  finally{if(operationSession===sessionGeneration){transfer=null;busy=false;}if(b.isConnected){b.disabled=false;if(b.dataset.op==="cancel-download"){b.dataset.op=op;b.innerHTML=originalButton;}}}
});
document.querySelector(".skip").addEventListener("click",event=>{
  event.preventDefault();el("portal-main").focus({preventScroll:true});el("portal-main").scrollIntoView({block:"start"});
});
window.addEventListener("hashchange",async()=>{
  consumeInvitationLink();
  const navigationEpoch=++epoch;
  if(state?.state==="mfa_required"){nav();if(!el("mfa-heading"))renderMfa();return;}
  if(accessRoutes.has(view())){closePracticeNav();closeOffice();await loadAccessFlow(navigationEpoch);return;}
  if(state?.state==="ready"){
    if(!railNav())closePracticeNav();closeOffice();normalizeRoute();
    try{
      await records(navigationEpoch);
      if(epoch===navigationEpoch&&state?.state==="ready"){
        el("portal-main").focus({preventScroll:true});window.scrollTo({top:0,left:0,behavior:"instant"});
      }
    }catch(e){
      if(epoch!==navigationEpoch||state?.state!=="ready")return;
      if(e.status===401)signedOut(e.message);else errorScreen(e.message);
    }
  }else await load();
});
async function startPortal(){
  consumeInvitationLink();
  const url=new URL(location.href),code=url.searchParams.get("code"),providerError=url.searchParams.has("error")||/^#(?:error|access_token)=/.test(url.hash);
  if(code||providerError){
    for(const name of ["code","error","error_code","error_description"])url.searchParams.delete(name);
    url.hash="recover";
  }
  if(code||providerError)history.replaceState(null,"",url);
  if(providerError){
    const token=++epoch;clearAccountFlow();accessFresh=true;state={state:"signed_out"};
    await loadAccessFlow(token);if(token===epoch)status("The verification link could not be completed. Reopen your invitation or request a new recovery email.",true);return;
  }
  if(code){
    const token=++epoch;
    state={state:"signed_out"};nav();content.innerHTML=intro("PRIVATE PRACTICE","Verifying your link","Please keep this browser open.");
    try{
      const result=await request("auth.callback",{code});if(token!==epoch)return;
      signedOut();sessionSync.publish("logout");
      accessFlow={...result,emailReady:true};accessFresh=false;
      const current=new URL(location.href);current.hash=accessFlow.flow==="invitation"?"activate":"recover/"+recoveryReturnTo();history.replaceState(null,"",current);renderAccessFlow();
    }catch(error){if(token!==epoch)return;await loadAccessFlow(token);if(token===epoch)status(error.message,true);}
    return;
  }
  await load();
}
startPortal();

document.addEventListener("submit",async event=>{
  const form=event.target;if(!form.matches("[data-assignment-report]"))return;
  event.preventDefault();if(busy)return;busy=true;
  const token=epoch;
  try{
    await request("matter.access",{scope,action:"report",payload:{caseId:form.dataset.case,grantId:form.dataset.grant,report:form.elements.report.value}});
    if(token===epoch)await records();
  }catch(error){if(token===epoch)status(error.message,true);}
  finally{busy=false;}
});
