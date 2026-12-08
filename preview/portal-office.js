import {fileRows,linkRows,activityRows,workspaceTools,searchForm,size} from "./portal-resources.js?v=21";
// Authenticated office UI. All records and mutations come from the scoped server API.
export const officeRoutes = new Set(["office","intake","matters","matter","docket","documents","billing","workspace"]);
export const officeTitles = {office:"Desk",intake:"Intake",matters:"Matters",matter:"Matter file",docket:"Docket",documents:"Documents & notes",billing:"Billing",workspace:"Google Workspace"};
const e=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const date=v=>{if(!v)return "No date";const x=new Date(v.length===10?v+"T12:00:00Z":v);return Number.isFinite(+x)?new Intl.DateTimeFormat("en-PH",{month:"short",day:"numeric",year:"numeric",timeZone:"Asia/Manila"}).format(x):"No date";};
const pesos=n=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(Number(n||0)/100);
const today=()=>new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Manila"}).format(new Date());
const label=s=>({pending_conflict:"Conflict review",conflict_cleared:"Engagement decision",declined:"Declined",engaged:"Active matter",closed:"Closed",proposed:"Proposed — verify",confirmed:"Confirmed",open:"Open",done:"Completed",task:"Task",deadline:"Deadline",hearing:"Hearing",appointment:"Appointment",note:"Internal note",draft:"Working draft",fee:"Professional fee",expense:"Expense"})[s]||s;
const btn=(title,op,id="",primary=false)=>'<button type="button" class="'+(primary?'primary':'secondary')+'" data-office="'+e(op)+'" data-id="'+e(id)+'">'+e(title)+'</button>';
const empty=msg=>'<div class="office-empty">'+e(msg)+'</div>';
const section=(title,body,actions="")=>'<section class="office-section"><header class="office-section-head"><h2>'+e(title)+'</h2>'+actions+'</header>'+body+'</section>';
const status=s=>'<span class="office-status" data-status="'+e(s)+'">'+e(label(s))+'</span>';
const options=(rows,placeholder,chosen="")=>'<option value="">'+e(placeholder)+'</option>'+rows.map(x=>'<option value="'+e(x.id)+'"'+(x.id===chosen?' selected':'')+'>'+e(x.name||x.title)+'</option>').join("");
const caseHref=id=>"#matter/"+encodeURIComponent(id);
const input=(l,n,value="",max=160,required=true)=>'<label>'+e(l)+'<input name="'+e(n)+'" value="'+e(value)+'" maxlength="'+max+'" '+(required?'required':'')+'></label>';
const area=(l,n,value="",max=2000)=>'<label>'+e(l)+'<textarea name="'+e(n)+'" rows="4" maxlength="'+max+'" required>'+e(value)+'</textarea></label>';
const select=(l,n,opts,required=true)=>'<label>'+e(l)+'<select aria-label="'+e(l)+'" name="'+e(n)+'" '+(required?'required':'')+'>'+opts+'</select></label>';
const hidden=(n,v)=>'<input type="hidden" name="'+e(n)+'" value="'+e(v)+'">';
const approved=()=>'<p class="office-form-note">This decision is recorded with your account and does not itself publish anything to the client.</p>';
const find=(data,id)=>data.cases.find(x=>x.id===id);
const engaged=data=>data.cases.filter(x=>x.stage==="engaged");
const ownerName=(data,id)=>data.recipients.find(x=>x.id===id)?.name||"Not enrolled";
const matterLink=(data,id)=>{const c=find(data,id);return c?'<a href="'+e(caseHref(id))+'">'+e(c.title)+'</a>':"Matter record";};
const caseRows=(data,rows)=>rows.length?rows.map(c=>'<article class="office-row"><div class="office-row-main"><p class="office-meta">'+e(c.file_ref)+' · '+e(c.category)+'</p><h3><a href="'+e(caseHref(c.id))+'">'+e(c.title)+'</a></h3><p class="office-meta">'+e(ownerName(data,c.recipient_id))+'</p></div><div class="office-row-actions">'+status(c.stage)+(c.stage==="pending_conflict"?btn("Review conflict","case.conflict",c.id):c.stage==="conflict_cleared"?btn("Review engagement","case.engage",c.id):"")+'</div></article>').join(""):empty("No records in this section.");
const workRows=(data,rows)=>rows.length?rows.map(w=>'<article class="office-row work-row"><div class="office-date"><strong>'+e(w.due?date(w.due):"Undated")+'</strong><span>'+e(label(w.kind))+'</span></div><div class="office-row-main"><h3>'+e(w.label)+'</h3><p class="office-meta">'+matterLink(data,w.case_id)+'</p><p class="office-source">Source: '+e(w.source)+'</p></div><div class="office-row-actions">'+status(w.state)+(w.state==="proposed"?btn("Confirm date","work.confirm",w.id):["open","confirmed"].includes(w.state)?btn("Complete","work.complete",w.id):"")+((w.kind!=="task"&&["proposed","confirmed"].includes(w.state))?btn("Revise date","work.revise",w.id):"")+'</div></article>').join(""):empty("No docket items in this section.");
const entries=(data,rows)=>rows.length?rows.map(x=>'<article class="office-row"><div class="office-row-main"><p class="office-meta">'+e(label(x.kind))+' · '+matterLink(data,x.case_id)+'</p><h3>'+e(x.title)+'</h3><p class="office-entry-body">'+e(x.body)+'</p><small class="office-meta">'+e(date(x.created_at))+'</small></div>'+(x.amount!=null?'<strong class="office-amount">'+e(pesos(x.amount))+'</strong>':"")+'</article>').join(""):empty("No internal entries yet.");
export function normalizeOffice(raw){if(!raw||!["cases","work","entries","recipients"].every(k=>Array.isArray(raw[k])))throw Error("The office records response was incomplete.");return {...raw,files:Array.isArray(raw.files)?raw.files:[],links:Array.isArray(raw.links)?raw.links:[],activity:Array.isArray(raw.activity)?raw.activity:[]};}
export function renderOffice(data,route,selected,notice){
  const active=engaged(data),queue=data.cases.filter(c=>["pending_conflict","conflict_cleared"].includes(c.stage));
  const work=data.work.filter(w=>w.state!=="done"),d=today(),overdue=work.filter(w=>w.due&&w.due<d&&w.state!=="proposed"),upcoming=work.filter(w=>w.due&&w.due>=d&&w.state!=="proposed");
  let title=officeTitles[route]||"Desk",intro="Persistent practice records · Manila time",body="",actions="";
  if(route==="office"){
    actions=btn("New inquiry","case.create","",true);
    body='<div class="office-columns">'+section("Needs a decision",caseRows(data,queue.slice(0,6)), '<a class="office-link" href="#intake">All intake</a>')+section("Deadline watch",workRows(data,[...overdue,...upcoming].slice(0,7)),'<a class="office-link" href="#docket">Full docket</a>')+'</div>'+
      section("Proposed dates",workRows(data,work.filter(w=>w.state==="proposed").slice(0,6)))+
      section("Active matters",caseRows(data,active.slice(0,8)),'<a class="office-link" href="#matters">All matters</a>');
  }else if(route==="intake"){
    intro="Conflict review and engagement are distinct decisions.";actions=btn("New inquiry","case.create","",true);
    body=searchForm()+section("Awaiting review",caseRows(data,queue))+section("Declined inquiries",caseRows(data,data.cases.filter(c=>c.stage==="declined")));
  }else if(route==="matters"){
    actions='<a class="office-link" href="#intake">Open intake</a>';
    body=searchForm()+section("Active matters",caseRows(data,active))+section("Closed matters",caseRows(data,data.cases.filter(c=>c.stage==="closed")));
  }else if(route==="matter"){
    const c=find(data,selected);
    if(!c){title="Matter unavailable";body=empty("This matter is not available to your account. Select a matter from the list.");}
    else{
      title=c.title;intro=c.file_ref+" · "+c.category;
      actions='<a class="office-link" href="#matters">All matters</a>';
      const available=c.stage==="engaged";
      body='<section class="matter-summary"><div class="office-section-head"><h2>Matter brief</h2>'+status(c.stage)+'</div><dl class="office-facts"><div><dt>Parties</dt><dd>'+e(c.parties)+'</dd></div><div><dt>Authorized recipient</dt><dd>'+e(ownerName(data,c.recipient_id))+'</dd></div><div><dt>Conflict decision</dt><dd>'+e(c.conflict_reason||"Awaiting review")+'</dd></div><div><dt>Engagement decision</dt><dd>'+e(c.engagement_reason||"Not approved")+'</dd></div></dl><p class="office-entry-body">'+e(c.summary)+'</p><div class="office-button-row">'+
       (c.stage==="pending_conflict"?btn("Review conflict","case.conflict",c.id,true):c.stage==="conflict_cleared"?btn("Review engagement","case.engage",c.id,true):"")+
       (!c.recipient_id&&["conflict_cleared","engaged"].includes(c.stage)?btn("Bind authorized recipient","case.recipient",c.id):"")+
       (available?'<a class="office-link" href="#manage/'+encodeURIComponent(c.id)+'">Release approved update</a>'+btn("Close matter","case.close",c.id):"")+'</div></section>'+
       section("Docket and tasks",workRows(data,data.work.filter(w=>w.case_id===c.id)),available?btn("Add work","work.create",c.id,true):"")+
       section("Internal notes and documents",entries(data,data.entries.filter(x=>x.case_id===c.id&&["note","draft"].includes(x.kind))),available?btn("Add note or draft","entry.document",c.id,true):"")+
       section("Matter documents",fileRows(data,data.files.filter(f=>f.case_id===c.id)),available?btn("Upload document","file.add",c.id,true):"")+
       section("Google files & folders",linkRows(data,data.links.filter(x=>x.case_id===c.id))+'<div class="context-tools"><a href="https://drive.google.com/" target="_blank" rel="noopener noreferrer">Open Drive ↗</a><a href="https://docs.google.com/document/" target="_blank" rel="noopener noreferrer">Open Docs ↗</a></div>',available?btn("Add Google reference","google.add",c.id):"")+
       section("Fee and expense ledger",entries(data,data.entries.filter(x=>x.case_id===c.id&&["fee","expense"].includes(x.kind))),available?btn("Record fee or expense","entry.ledger",c.id,true):"")+
       section("Matter activity",activityRows(data.activity.filter(x=>x.case_id===c.id)));
    }
  }else if(route==="docket"){
    intro="Verify legal dates against their original source before relying on them.";actions=active.length?btn("Add work","work.create","",true):"";
    body=section("Dates awaiting confirmation",workRows(data,work.filter(w=>w.state==="proposed")))+section("Overdue",workRows(data,overdue))+section("Upcoming and today",workRows(data,upcoming))+section("Undated tasks",workRows(data,work.filter(w=>!w.due)))+section("Completed",workRows(data,data.work.filter(w=>w.state==="done")))+'<div class="context-tools"><a href="https://calendar.google.com/" target="_blank" rel="noopener noreferrer">Open Google Calendar ↗</a></div>';
  }else if(route==="documents"){
    intro="Working drafts and notes remain internal unless counsel expressly releases a separate snapshot.";actions=active.length?btn("Add note or draft","entry.document","",true):"";
    body=section("Document register",'<p class="office-form-note">PDF, PNG and JPEG · 2 MiB per file. '+e(size(data.file_bytes||0))+' of 20 MiB allocated. Files are downloadable, not rendered inline.</p>'+fileRows(data,data.files),active.length?btn("Upload document","file.add","",true):"")+
      section("Private working records",entries(data,data.entries.filter(x=>["note","draft"].includes(x.kind))))+
      section("Google files & folders",linkRows(data,data.links)+'<div class="context-tools"><a href="https://drive.google.com/" target="_blank" rel="noopener noreferrer">Open Drive ↗</a><a href="https://docs.google.com/document/" target="_blank" rel="noopener noreferrer">Open Docs ↗</a></div>',active.length?btn("Add Google reference","google.add","",true):"");
  }else if(route==="workspace"){
    intro="Working files and folders, organized by matter.";
    actions=active.length?btn("Link Google file","google.add","",true):"";
    body=section("Matter-linked files",linkRows(data,data.links))+
      workspaceTools();
  }else if(route==="billing"){
    const fees=data.entries.filter(x=>x.kind==="fee"),expenses=data.entries.filter(x=>x.kind==="expense");
    intro="Recorded fees and expenses are internal; this is not a payment collection service.";actions=active.length?btn("Record fee or expense","entry.ledger","",true):"";
    body='<dl class="ledger-summary"><div><dt>Recorded fees</dt><dd>'+e(pesos(fees.reduce((sum,x)=>sum+Number(x.amount||0),0)))+'</dd></div><div><dt>Recorded expenses</dt><dd>'+e(pesos(expenses.reduce((sum,x)=>sum+Number(x.amount||0),0)))+'</dd></div></dl><p class="office-form-note">Totals reflect loaded entries, not balances paid or outstanding.</p>'+section("Recorded professional fees",entries(data,fees))+section("Recorded expenses",entries(data,expenses));
  }
  const clipped=Number(data.case_count)>data.cases.length||Number(data.work_count)>data.work.length||Number(data.entry_count)>data.entries.length;
  return '<header class="office-page-head"><div><h1>'+e(title)+'</h1><p>'+e(intro)+'</p></div><div class="office-button-row">'+actions+'<button type="button" class="text-button" data-op="refresh">Refresh</button></div></header>'+notice+(clipped?'<p class="review-notice">Showing the latest bounded set of records. Older records are retained.</p>':"")+body+'<output id="portal-message" role="status"></output>';
}
export function formFor(data,op,id){
 const c=find(data,id),w=data.work.find(x=>x.id===id);
 const caseSelect=(chosen="")=>select("Matter","caseId",options(engaged(data).map(x=>({id:x.id,name:x.file_ref+" · "+x.title})),"Choose matter",chosen));
 const chooseRecipient=required=>select("Authorized recipient","recipient",options(data.recipients,required?"Choose approved account":"Not enrolled yet"),required);
 const fresh=hidden("id",crypto.randomUUID());
 if(op==="file.add")return {title:"Upload private document",action:op,resource:true,body:fresh+caseSelect(c?.id)+'<label>Document file<input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" required></label><p class="office-form-note">Maximum 2 MiB. The uploaded original stays private and immutable until explicitly released. Files are not malware-scanned; upload only trusted documents.</p>',submit:"Save document"};
 if(op==="google.add")return {title:"Link Google file or folder",action:op,resource:true,body:fresh+caseSelect(c?.id)+input("Reference title","title","",160)+'<label>Google file or folder URL<input name="url" type="url" maxlength="1600" required></label><p class="office-form-note">Supports Docs, Sheets, Slides and Drive. This saves a reference only and does not modify Google sharing.</p>',submit:"Save Google reference"};
 if(op==="case.create")return {title:"New inquiry",action:"case.create",body:fresh+input("File reference","reference","",40)+input("Matter title","title","",140)+input("Category","category","",100)+area("Parties involved","parties","",1000)+area("Initial facts","summary","",4000)+chooseRecipient(false)+'<p class="office-form-note">No engagement is established until conflict and engagement review are recorded.</p>',submit:"Save inquiry"};
 if(op==="case.recipient"&&c&&!c.recipient_id)return {title:"Bind client account",action:op,body:hidden("caseId",c.id)+chooseRecipient(true)+area("Reason for assigning this account","reason")+approved(),submit:"Bind recipient"};
 if(c&&["case.conflict","case.engage","case.close"].includes(op)){
  const stages=op==="case.conflict"?[["conflict_cleared","Clear conflict"],["declined","Decline"]]:op==="case.engage"?[["engaged","Approve engagement"],["declined","Decline"]]:[["closed","Close matter"]];
  return {title:op==="case.conflict"?"Conflict decision":op==="case.engage"?"Engagement decision":"Close matter",action:"case.transition",body:hidden("caseId",c.id)+hidden("expected",c.stage)+'<p class="office-form-note">'+e(c.title)+'</p>'+select("Decision","stage",'<option value="">Choose decision</option>'+stages.map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join(""))+(op==="case.conflict"?searchForm(true,c.id):"")+area("Decision rationale","reason")+approved(),submit:"Record decision"};
 }
 if(op==="work.create")return {title:"Add docket item",action:op,body:fresh+caseSelect(c?.id)+select("Work type","kind",'<option value="task">Task</option><option value="deadline">Deadline</option><option value="hearing">Hearing</option><option value="appointment">Appointment</option>')+input("Work item","label","",200)+'<label>Due or scheduled date<input type="date" name="due"></label>'+area("Source / instructions","source","",1000)+'<p class="office-form-note">Legal dates enter as proposals. Confirm them only after checking the source.</p>',submit:"Save work"};
 if(w&&["work.confirm","work.complete","work.revise"].includes(op)){
  const head=hidden("caseId",w.case_id)+hidden("id",w.id)+hidden("expected",w.state)+'<p class="office-form-note">'+e(w.label)+' · '+e(date(w.due))+' · '+e(w.source)+'</p>';
  if(op==="work.revise")return {title:"Revise date",action:op,body:head+'<label>Revised date<input type="date" name="due" value="'+e(w.due||"")+'" required></label>'+area("Revised source","source",w.source,1000)+'<p class="office-form-note">The revised date becomes proposed. Any previously released snapshot of this date is revoked.</p>',submit:"Save proposed date"};
  return {title:op==="work.confirm"?"Confirm date":"Complete work",action:"work.transition",body:head+hidden("state",op==="work.confirm"?"confirmed":"done")+area(op==="work.confirm"?"Verification rationale":"Completion note","reason")+approved(),submit:op==="work.confirm"?"Confirm date":"Mark completed"};
 }
 if(["entry.document","entry.ledger"].includes(op)){
  const finance=op==="entry.ledger";
  return {title:finance?"Record fee or expense":"Add internal record",action:"entry.add",body:fresh+caseSelect(c?.id)+select("Record type","kind",finance?'<option value="fee">Professional fee</option><option value="expense">Expense</option>':'<option value="note">Internal note</option><option value="draft">Working document</option>')+input("Title","title","",160)+area("Details","body","",10000)+(finance?'<label>Amount in PHP<input name="amount" inputmode="decimal" pattern="[0-9]+(\\.[0-9]{1,2})?" required></label>':"")+'<p class="office-form-note">Private office record. Not automatically visible to clients.</p>',submit:"Save record"};
 }
 throw Error("This record or action is unavailable. Refresh the office.");
}
