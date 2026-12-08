import {fileRows,linkRows,activityRows,workspaceTools,searchForm,size} from "./portal-resources.js?v=22";
// Authenticated office UI. All records and mutations come from the scoped server API.
export const officeRoutes = new Set(["office","intake","matters","matter","docket","documents","billing","workspace"]);
export const officeTitles = {office:"Desk",intake:"Intake",matters:"Matters",matter:"Matter file",docket:"Docket",documents:"Documents & notes",billing:"Billing",workspace:"Google links"};
const e=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const date=v=>{if(!v)return "No date";const x=new Date(v.length===10?v+"T12:00:00Z":v);return Number.isFinite(+x)?new Intl.DateTimeFormat("en-PH",{month:"short",day:"numeric",year:"numeric",timeZone:"Asia/Manila"}).format(x):"No date";};
const pesos=n=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(Number(n||0)/100);
const today=now=>{const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Manila"}).formatToParts(now).map(p=>[p.type,p.value]));return parts.year+"-"+parts.month+"-"+parts.day;};
const dayHeading=now=>new Intl.DateTimeFormat("en-PH",{weekday:"long",month:"long",day:"numeric",timeZone:"Asia/Manila"}).format(now);
const label=s=>({pending_conflict:"Conflict review",conflict_cleared:"Engagement decision",declined:"Declined",engaged:"Active matter",closed:"Closed",proposed:"Proposed — verify",confirmed:"Confirmed",open:"Open",done:"Completed",task:"Task",deadline:"Deadline",hearing:"Hearing",appointment:"Appointment",note:"Internal note",draft:"Working draft",fee:"Professional fee",expense:"Expense"})[s]||s;
const btn=(title,op,id="",primary=false)=>'<button type="button" class="'+(primary?'primary':'secondary')+'" data-office="'+e(op)+'" data-id="'+e(id)+'">'+e(title)+'</button>';
const empty=msg=>'<div class="office-empty">'+e(msg)+'</div>';
const section=(title,body,actions="",caption="",className="")=>'<section class="office-section'+(className?' '+e(className):'')+'"><header class="office-section-head"><h2>'+e(title)+'</h2>'+actions+'</header>'+(caption?'<p class="office-section-caption">'+e(caption)+'</p>':'')+body+'</section>';
const collectionEmpty=(title,copy,action="")=>'<div class="office-collection-empty"><h3>'+e(title)+'</h3><p>'+e(copy)+'</p>'+action+'</div>';
const archive=(title,rows,body)=>rows.length?'<details class="office-archive"><summary>'+e(title)+' <span>'+rows.length+'</span></summary>'+body+'</details>':"";
const shown=(total,limit,clipped=false)=>total>limit?'Showing '+limit+' of '+total+' loaded records.':clipped?'Counts and rows reflect loaded records.':"";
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
const workRows=(data,rows,day=today(new Date()))=>rows.length?rows.map(w=>{
  const timing=w.state==="done"?"done":w.state==="proposed"?"proposed":!w.due?"undated":w.due<day?"overdue":w.due===day?"today":"upcoming";
  const relative=timing==="overdue"?"Overdue":timing==="today"?"Today":"";
  return '<article class="office-row work-row" data-timing="'+timing+'"><div class="office-date">'+(w.due?'<time datetime="'+e(w.due)+'"><strong>'+e(date(w.due))+'</strong></time>':'<strong>Undated</strong>')+'<span>'+e(label(w.kind))+'</span>'+(relative?'<span class="work-timing">'+relative+'</span>':'')+'</div><div class="office-row-main"><h3>'+e(w.label)+'</h3><p class="office-meta">'+matterLink(data,w.case_id)+'</p><p class="office-source">Source: '+e(w.source)+'</p></div><div class="office-row-actions">'+status(w.state)+(w.state==="proposed"?btn("Confirm date","work.confirm",w.id):["open","confirmed"].includes(w.state)?btn("Complete","work.complete",w.id):"")+((w.kind!=="task"&&["proposed","confirmed"].includes(w.state))?btn("Revise date","work.revise",w.id):"")+'</div></article>';
}).join(""):empty("No docket items in this section.");
const entries=(data,rows)=>rows.length?rows.map(x=>'<article class="office-row"><div class="office-row-main"><p class="office-meta">'+e(label(x.kind))+' · '+matterLink(data,x.case_id)+'</p><h3>'+e(x.title)+'</h3><p class="office-entry-body">'+e(x.body)+'</p><small class="office-meta">'+e(date(x.created_at))+'</small></div>'+(x.amount!=null?'<strong class="office-amount">'+e(pesos(x.amount))+'</strong>':"")+'</article>').join(""):empty("No internal entries yet.");
export function normalizeOffice(raw){if(!raw||!["cases","work","entries","recipients"].every(k=>Array.isArray(raw[k])))throw Error("The office records response was incomplete.");return {...raw,files:Array.isArray(raw.files)?raw.files:[],links:Array.isArray(raw.links)?raw.links:[],activity:Array.isArray(raw.activity)?raw.activity:[]};}
export function renderOffice(data,route,selected,notice,now=new Date()){
  const active=engaged(data),queue=data.cases.filter(c=>["pending_conflict","conflict_cleared"].includes(c.stage));
  const work=data.work.filter(w=>w.state!=="done").sort((a,b)=>String(a.due||"9999").localeCompare(String(b.due||"9999"))),d=today(now),overdue=work.filter(w=>w.due&&w.due<d&&w.state!=="proposed"),upcoming=work.filter(w=>w.due&&w.due>=d&&w.state!=="proposed"),proposed=work.filter(w=>w.state==="proposed"),undated=work.filter(w=>!w.due&&w.state!=="proposed");
  const casesClipped=Number(data.case_count)>data.cases.length,workClipped=Number(data.work_count)>data.work.length,entriesClipped=Number(data.entry_count)>data.entries.length,clipped=casesClipped||workClipped||entriesClipped;
  let title=officeTitles[route]||"Desk",intro="",body="",actions="",kicker="";
  if(route==="office"){
    title="Your desk";kicker=dayHeading(now)+" · Manila";
    const hasOpenRecords=queue.length||work.length||active.length;
    intro=hasOpenRecords?"A clear view of your practice today.":"Every matter starts with a careful first step.";
    actions=hasOpenRecords?btn("New inquiry","case.create","",true):"";
    const metric=(href,count,name,context)=>'<a class="desk-metric" href="'+href+'"><strong>'+count+'</strong><span>'+e(name)+'</span><small>'+e(context)+'</small></a>';
    const metrics='<nav class="desk-metrics" aria-label="Practice overview">'+metric("#intake",queue.length,"Awaiting review",casesClipped?"Loaded inquiries":"Conflict & engagement")+metric("#docket",work.length,"Open work",workClipped?"Loaded docket items":overdue.length?overdue.length+" overdue":proposed.length?proposed.length+" to confirm":"Dates & tasks")+metric("#matters",active.length,"Active matters",casesClipped?"Loaded matters":"Open matter files")+'</nav>';
    if(!hasOpenRecords){
      const isNew=!data.cases.length&&!data.work.length&&!clipped;
      body='<div class="desk-overview">'+metrics+'<section class="desk-empty" aria-labelledby="desk-empty-title"><div class="desk-empty-mark" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M10 14h11l4 5h13v20H10V14Z" stroke="currentColor" stroke-width="1.4"/><path d="M15 9h22v10M17 26h14M17 31h9" stroke="currentColor" stroke-width="1.4"/></svg></div><div class="desk-empty-copy"><p class="eyebrow">'+(isNew?'A considered beginning':'Your daily overview')+'</p><h2 id="desk-empty-title">'+(isNew?'Start with an inquiry.':'No open work in this view.')+'</h2><p>'+(isNew?'Record the parties and initial facts. Conflict and engagement review will guide the next step.':clipped?'No open items appear in the loaded records. Search the matter register for older files.':'Return to your matter register, or record a new inquiry when it arrives.')+'</p><div class="desk-empty-actions">'+btn("New inquiry","case.create","",true)+(isNew?'':'<a class="office-link" href="#matters">Open matter register</a>')+'</div></div></section></div>';
    }else{
      const attention=(overdue.length?section("Needs attention",workRows(data,overdue.slice(0,3),d),'<a class="office-link" href="#docket">View docket</a>',shown(overdue.length,3,workClipped),"desk-attention"):"")+(queue.length?section("Awaiting your decision",caseRows(data,queue.slice(0,4)),'<a class="office-link" href="#intake">View intake</a>',shown(queue.length,4,casesClipped)):"")+(proposed.length?section("Dates to confirm",workRows(data,proposed.slice(0,3),d),'',shown(proposed.length,3,workClipped)):"");
      const matters=active.length?section("Active matters",caseRows(data,active.slice(0,5)),'<a class="office-link" href="#matters">All matters</a>',shown(active.length,5,casesClipped)):"";
      const agenda=section("On the horizon",upcoming.length?workRows(data,upcoming.slice(0,4),d):'<p class="desk-quiet">No upcoming dates'+(workClipped?' in the loaded records':' in this view')+'.</p>','<a class="office-link" href="#docket">Full docket</a>',shown(upcoming.length,4,workClipped))+(undated.length?section("Without a date",workRows(data,undated.slice(0,3),d),'',shown(undated.length,3,workClipped)):"");
      body='<div class="desk-overview">'+metrics+'<div class="desk-layout'+(!attention&&!matters?' desk-layout-single':'')+'">'+(attention||matters?'<div class="desk-priority">'+attention+matters+'</div>':'')+'<aside class="desk-agenda" aria-label="Upcoming work">'+agenda+'</aside></div></div>';
    }
  }else if(route==="intake"){
    intro="A careful beginning for every matter.";actions=btn("New inquiry","case.create","",true);
    const declined=data.cases.filter(c=>c.stage==="declined");
    body=searchForm()+section("Awaiting review",queue.length?caseRows(data,queue):collectionEmpty("No inquiries awaiting review.",casesClipped?"No pending inquiries appear in the loaded records. Use search to find older files.":"New inquiries begin here, with separate conflict and engagement decisions."),'',casesClipped?'Counts and rows reflect loaded records.':queue.length?queue.length+" "+(queue.length===1?'inquiry needs':'inquiries need')+" a decision.":"")+archive("Declined inquiries",declined,caseRows(data,declined));
  }else if(route==="matters"){
    intro="The file, the next step, and the record behind it.";actions='<a class="office-link" href="#intake">Open intake</a>';
    const closed=data.cases.filter(c=>c.stage==="closed");
    body=searchForm()+section("Active matters",active.length?caseRows(data,active):collectionEmpty("No active matters in this view.",casesClipped?"Search the register to find older matters.":"An inquiry becomes an active matter after conflict and engagement review."),'',casesClipped?'Counts and rows reflect loaded records.':active.length?active.length+" "+(active.length===1?'open matter':'open matters')+".":"")+archive("Closed matters",closed,caseRows(data,closed));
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
    intro="Dates in Manila time. Confirm proposed dates against their source.";actions=active.length?btn("Add work","work.create","",true):"";
    const completed=data.work.filter(w=>w.state==="done");
    body=(overdue.length?section("Overdue",workRows(data,overdue,d),'',"Confirmed dates and open tasks requiring attention."):"")+(proposed.length?section("Awaiting confirmation",workRows(data,proposed,d),'',"Check the original source before confirming a legal date."):"")+(upcoming.length?section("Today & upcoming",workRows(data,upcoming,d)):"")+(undated.length?section("Without a date",workRows(data,undated,d)):"")+
      (!work.length?collectionEmpty("No open docket items in this view.",workClipped?"Older records are retained outside the loaded set.":active.length?"Add a task, deadline, hearing or appointment to an active matter.":"Open a matter through intake before adding dates and tasks.",!active.length?'<a class="office-link" href="#intake">Open intake</a>':""):"")+archive("Completed work",completed,workRows(data,completed,d))+'<div class="context-tools"><a href="https://calendar.google.com/" target="_blank" rel="noopener noreferrer">Open Google Calendar ↗</a></div>';
  }else if(route==="documents"){
    intro="Working drafts and notes remain internal unless counsel expressly releases a separate snapshot.";actions=active.length?btn("Add note or draft","entry.document","",true):"";
    body=section("Document register",'<p class="office-form-note">PDF, PNG and JPEG · 2 MiB per file. '+e(size(data.file_bytes||0))+' of 20 MiB allocated. Files are downloadable, not rendered inline.</p>'+fileRows(data,data.files),active.length?btn("Upload document","file.add","",true):"")+
      section("Private working records",entries(data,data.entries.filter(x=>["note","draft"].includes(x.kind))))+
      section("Google files & folders",linkRows(data,data.links)+'<div class="context-tools"><a href="https://drive.google.com/" target="_blank" rel="noopener noreferrer">Open Drive ↗</a><a href="https://docs.google.com/document/" target="_blank" rel="noopener noreferrer">Open Docs ↗</a></div>',active.length?btn("Add Google reference","google.add","",true):"");
  }else if(route==="workspace"){
    intro="Your working files, kept close to the matter.";
    actions=active.length&&data.links.length?btn("Link Google file","google.add","",true):"";
    body='<p class="google-reference-note">Saved links open in Google with their existing sharing permissions. Files, email and calendars are not synced here.</p>'+section("Matter links",data.links.length?linkRows(data,data.links):collectionEmpty("Keep the working file with its matter.",active.length?"Save a link to a Google document, spreadsheet, presentation or Drive folder.":"After opening a matter, add its Google files and folders here.",active.length?btn("Link Google file","google.add","",true):'<a class="office-link" href="#intake">Open intake</a>'))+workspaceTools();
  }else if(route==="billing"){
    const fees=data.entries.filter(x=>x.kind==="fee"),expenses=data.entries.filter(x=>x.kind==="expense");
    intro="Recorded fees and expenses are internal; this is not a payment collection service.";actions=active.length?btn("Record fee or expense","entry.ledger","",true):"";
    body='<dl class="ledger-summary"><div><dt>Recorded fees</dt><dd>'+e(pesos(fees.reduce((sum,x)=>sum+Number(x.amount||0),0)))+'</dd></div><div><dt>Recorded expenses</dt><dd>'+e(pesos(expenses.reduce((sum,x)=>sum+Number(x.amount||0),0)))+'</dd></div></dl><p class="office-form-note">Totals reflect loaded entries, not balances paid or outstanding.</p>'+section("Recorded professional fees",entries(data,fees))+section("Recorded expenses",entries(data,expenses));
  }
  return '<header class="office-page-head'+(route==="office"?' desk-page-head':'')+'"><div class="office-heading-copy">'+(kicker?'<p class="office-kicker">'+e(kicker)+'</p>':'')+'<h1>'+e(title)+'</h1>'+(intro?'<p>'+e(intro)+'</p>':'')+'</div><div class="office-button-row">'+actions+'<button type="button" class="text-button refresh-button" data-op="refresh" aria-label="Refresh records"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M19.2 8a8 8 0 1 0 .6 6M19 3v5h-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Refresh</span></button></div></header>'+notice+(clipped?'<p class="review-notice">Showing a limited set of records. Counts reflect loaded records; older records are retained. Search the matter register to find older files.</p>':"")+body+'<output id="portal-message" role="status"></output>';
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
