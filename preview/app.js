
import {demoCall} from "/assets/demo-transport.js";
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const paths={
 sun:"M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2",
 scan:"M8 4H4v4 M16 4h4v4 M4 16v4h4 M20 16v4h-4 M7 12h10",
 bell:"M6 10a6 6 0 1 1 12 0v5l2 3H4l2-3z M10 21h4",
 panel:"M3 4h18v16H3z M15 4v16",
 left:"m15 6-6 6 6 6",
 minus:"M5 12h14",
 lock:"M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3",
 home:"M3 10.5 12 3l9 7.5V21H3z M9 21v-7h6v7",
 inbox:"M4 4h16l2 12v4H2v-4z M2 16h6l2 3h4l2-3h6",
 brief:"M3 7h18v14H3z M8 7V3h8v4 M3 12l9 3 9-3",
 calendar:"M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18",
 files:"M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h8",
 users:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8",
 search:"M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14 M15 15l6 6",
 plus:"M12 5v14 M5 12h14",
 chevron:"m9 6 6 6-6 6",
 check:"m4 12 5 5L20 6",
 clock:"M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 7v5l3 2",
 globe:"M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M3 12h18 M12 3c-5 5-5 13 0 18 5-5 5-13 0-18",
 shield:"M12 2 3 6v6c0 5 4 8 9 10 5-2 9-5 9-10V6z M8 12l3 3 5-6",
 arrow:"M4 12h15 M13 6l6 6-6 6",
 back:"M20 12H5 M11 6l-6 6 6 6",
 more:"M4 12h1 M11 12h1 M18 12h1",
 folder:"M3 6h7l2 2h9v13H3z",
 note:"M4 3h16v18H4z M8 8h8 M8 12h8 M8 16h5",
 export:"M12 3v12 M7 10l5 5 5-5 M3 16v5h18v-5",
 refresh:"M20 8a8 8 0 1 0 1 7 M20 3v5h-5",
 mail:"M3 5h18v14H3z M3 6l9 7 9-7",
 settings:"M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6"
};
function icon(n){return '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="'+(paths[n]||paths.note)+'"/></svg>'}
function brand(sub="Legal office"){return '<div class="wordmark"><span class="brand-symbol" aria-hidden="true">C</span><div><b>Calibugan</b><small>'+esc(sub)+'</small></div></div>'}
const btn=(label,act,id="",primary=false,ic="")=>'<button type="button" class="btn'+(primary?' primary':'')+'" data-act="'+esc(act)+'" data-id="'+esc(id)+'">'+(ic?icon(ic):"")+esc(label)+'</button>';
const status=(text,cls="")=>'<span class="status '+cls+'">'+esc(text)+'</span>';
const empty=(s)=>'<div class="empty">'+esc(s)+'</div>';
const navItems=[["today","sun","Today"],["intake","inbox","Intake"],["matters","folder","Matters"],["calendar","calendar","Calendar"],["documents","files","Documents"],["releases","mail","Client updates"],["settings","settings","Office settings"],["notes","note","Notes"]];
let context=null,model={},route="today",selected="",busy=false,toastTimer,returnFocus,intakeFilter="pending",matterFilter="",agendaDay="",calendarFilter="open",deskFilter="all",deskSelection="",matterTab="overview",weekOffset=0,agendaMode="day",mobileDetail=false,documentId="",docZoom=100;
const stagedFiles=new Map();
function dateLabel(value){if(!value)return "";let d=new Date(value);if(!Number.isFinite(d.getTime()))return "";return new Intl.DateTimeFormat("en-PH",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}).format(d)}
function dateChip(value){if(!value)return '<span class="glyph">'+icon("clock")+'</span>';let d=new Date(value);return '<span class="caldate"><small>'+esc(new Intl.DateTimeFormat("en",{month:"short",timeZone:"UTC"}).format(d))+'</small><b>'+d.getUTCDate()+'</b></span>'}
function todayDate(){return new Intl.DateTimeFormat("en-PH",{weekday:"long",month:"long",day:"numeric",year:"numeric",timeZone:"Asia/Manila"}).format(new Date())}
function flash(s,error=false){const t=$("toast");t.textContent=s;t.className=error?"show error":"show";clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.className="",4200)}
const officeAction=(op,b)=>demoCall("action",{op,...b});
async function refresh(){context=await demoCall("context");model=await demoCall("model")}
async function ready(role="lawyer"){
 if(!context){try{await refresh()}catch{await demoCall("start");await refresh()}}
 if(context.role!==role){disposeStaged();await demoCall("switch",{role,firm:context.firm});await refresh()}
}
function go(r,id=""){
 if(r==="matter"&&(route!==r||selected!==id)){matterTab=authorizedFiles(id).length?"files":"overview";documentId="";docZoom=100}
 if(r!=="today")mobileDetail=false;
 route=r;selected=id;
 const h=r==="site"?"#site":r==="matter"?"#matter/"+id:"#"+r;
 if(location.hash!==h)history.pushState(null,"",h);
 render();window.scrollTo(0,0)
}
function routeFromHash(){const [r,id]=location.hash.slice(1).split("/");route=["site","today","intake","matters","matter","calendar","documents","releases","settings","client","notes"].includes(r)?r:"today";selected=id||"";mobileDetail=false}
function site(){
 return '<div class="access-site"><header class="access-header"><button class="brand-button" data-act="site" aria-label="Calibugan home">'+brand("Attorney-at-law")+'</button>'+btn("Office workspace","office","",true,"arrow")+'</header><main id="content" class="access-content"><div class="access-identity"><div class="identity-mark" aria-hidden="true">RC</div><div><p class="eyebrow">TAGBILARAN · BOHOL</p><h1>Rudeza Sheena<br>Calibugan</h1><p>Attorney-at-law</p></div></div><div class="access-divider"></div><div class="access-section"><h2>Legal office access</h2><div class="access-links"><button data-act="office" class="access-link"><span class="access-icon">'+icon("brief")+'</span><span><strong>Office workspace</strong><small>Intake, matters, deadlines and documents</small></span>'+icon("arrow")+'</button><button data-act="client" class="access-link"><span class="access-icon">'+icon("users")+'</span><span><strong>Client access</strong><small>View shared matter updates</small></span>'+icon("arrow")+'</button><button data-act="consult-info" class="access-link"><span class="access-icon">'+icon("calendar")+'</span><span><strong>Consultation information</strong><small>What to prepare before meeting an attorney</small></span>'+icon("arrow")+'</button></div></div><div class="access-notice"><span>'+icon("shield")+'</span><div><strong>Online appointments and live client sign-in are not enabled.</strong><p>Office records on this site are local sample records. Do not enter personal or confidential information. No inquiry is sent to the attorney.</p></div></div></main><footer class="access-footer">Calibugan · Tagbilaran, Bohol</footer></div>'
}
const pending=()=> (model.inquiries||[]).filter(x=>!x.converted);
const openWork=()=> (model.work||[]).filter(x=>x.status!=="done");
const matters=()=>model.matters||[];
function matterName(id){return matters().find(m=>m.id===id)?.title||"Assigned matter"}
function navItem(r,i,label,mobile=false){return '<button type="button" class="'+(mobile?'':'navitem ')+(route===r||(route==="matter"&&r==="matters")?"active":"")+'" data-act="nav" data-id="'+r+'" aria-current="'+(route===r||(route==="matter"&&r==="matters")?"page":"false")+'">'+icon(i)+'<span>'+label+'</span>'+(!mobile&&r==="intake"&&pending().length?'<span class="count">'+pending().length+'</span>':"")+'</button>'}
function shell(body){
 const label=route==="matter"?"Matters":navItems.find(n=>n[0]===route)?.[2]||"Today";
 const item=k=>navItems.find(n=>n[0]===k);
 const nav=keys=>keys.map(k=>navItem(...item(k))).join("");
 const pinned=matters().slice(0,5);
 return '<div class="office apple-office"><aside class="rail" aria-label="Office navigation"><div class="rail-brand"><button class="brand-button" data-act="office" aria-label="Calibugan office">'+brand()+'</button></div><div class="nav-group"><p class="space-label">Workspace</p><nav class="main-navigation">'+nav(["today","matters","calendar","intake"])+'</nav></div><div class="nav-group secondary-navigation"><p class="space-label">Working files</p><nav>'+nav(["documents","notes"])+'</nav></div>'+(pinned.length?'<div class="nav-group pinned-matters"><p class="space-label">Pinned matters</p><nav>'+pinned.map((m,i)=>'<button class="navitem pinned-item '+(route==="matter"&&selected===m.id?"active":"")+'" data-act="matter" data-id="'+esc(m.id)+'"><i class="pin-dot pin-'+(i%3)+'"></i><span>'+esc(m.title)+'</span></button>').join("")+'</nav></div>':'')+'<div class="railfoot"><button class="account-menu" data-act="more" aria-label="Workspace options"><span class="practice-avatar">RC</span><span><strong>R. S. Calibugan</strong><small>Office settings</small></span>'+icon("chevron")+'</button></div></aside><div class="workspace"><header class="office-header"><div class="header-trail"><span class="header-root">Office</span>'+icon("chevron")+'<strong>'+esc(label)+'</strong></div><button class="mobile-brand brand-button" data-act="office" aria-label="Calibugan office">'+brand()+'</button><div class="office-tools"><button class="search-trigger" data-act="search" aria-label="Search records">'+icon("search")+'<span class="long">Search records</span><kbd>⌘ K</kbd></button><button class="alert-trigger" data-act="notifications" aria-label="Requires attention">'+icon("bell")+(decisionEntries().length?'<i></i>':'')+'</button>'+btn("New item","new-item","",true,"plus")+'</div></header><div class="workspace-scroll '+(route==="today"?"is-today":route==="matter"||route==="matters"?"is-file":"")+'"><main class="content '+(route==="today"?"today-content":route==="matter"||route==="matters"?"file-content-shell":"")+'" id="content">'+body+'</main></div><nav class="mobile-nav" aria-label="Mobile navigation">'+navItem(...item("today"),true)+navItem(...item("matters"),true)+'<button class="scan-nav" data-act="scan" aria-label="Scan document"><span>'+icon("scan")+'</span><span>Scan</span></button>'+navItem(...item("calendar"),true)+'<button data-act="more" aria-label="More options">'+icon("more")+'<span>More</span></button></nav></div></div>'
}
function pagehead(kicker,title,sub,action=""){return '<div class="pagehead"><div><p class="date-label">'+esc(kicker)+'</p><h1>'+esc(title)+'</h1>'+(sub?'<p class="page-description">'+esc(sub)+'</p>':"")+'</div><div class="pagehead-action">'+action+'</div></div>'}
function section(title,content,action=""){return '<section class="section"><header class="section-title"><h2>'+esc(title)+'</h2>'+action+'</header>'+(content||'<p class="quiet-row">Nothing to show.</p>')+'</section>'}
function listRow(i,title,detail,actions="",end="",lead=""){return '<article class="listrow">'+(lead||'<span class="glyph">'+icon(i)+'</span>')+'<div class="body"><p class="title">'+esc(title)+'</p>'+(detail?'<p class="detail">'+esc(detail)+'</p>':"")+(actions?'<div class="actions">'+actions+'</div>':"")+'</div>'+end+'</article>'}
function workRow(w){let action="";if(w.status!=="done"){const label=w.kind==="folder"?(w.status==="checked out"?"Return folder":"Check out"):w.status==="unconfirmed"?"Confirm deadline":"Mark complete";action=btn(label,"update-work",w.id)}return listRow(w.kind==="deadline"?"calendar":w.kind==="folder"?"folder":w.kind==="note"?"note":"check",w.label,[matterName(w.matter),w.source,w.due&&dateLabel(w.due)].filter(Boolean).join(" · "),action,status(w.status,w.status==="unconfirmed"?"pending":w.status==="done"?"closed":""),w.due?dateChip(w.due):"")}
function stageLabel(i){if(i.converted)return ["Matter opened","closed"];if(i.conflict==="decline"||i.engagement==="declined")return ["Declined","closed"];if(i.engagement==="approved")return ["Ready to open",""];if(i.conflict==="clear")return ["Engagement review","pending"];if(i.conflict==="hold")return ["On hold","pending"];return ["Conflict review","pending"]}
function intakeRow(i){const [label,cls]=stageLabel(i);return '<article class="decision-row"><div class="decision-letter" aria-hidden="true">'+esc((i.name||"I").trim().split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase())+'</div><div class="decision-copy"><div class="row decision-title"><h3>'+esc(i.name)+'</h3>'+status(label,cls)+'</div><p>'+esc(i.summary)+'</p><small>'+esc(i.other_party?"Other party: "+i.other_party:"No other party supplied")+'</small></div>'+btn("Review inquiry","review",i.id,false,"chevron")+'</article>'}
function matterCard(m){const w=openWork().filter(x=>x.matter===m.id);const next=w.slice().sort((a,b)=>(dueKey(a.due)||"9999").localeCompare(dueKey(b.due)||"9999"))[0];return '<button class="matter-card" data-act="matter" data-id="'+esc(m.id)+'"><span class="matter-mark">'+icon("brief")+'</span><div class="body"><span class="matter-ref">MATTER / '+esc(m.id.slice(0,8).toUpperCase())+'</span><p class="name">'+esc(m.title)+'</p><p>'+esc(next?next.label:"No open work items")+'</p></div><div class="matter-meta"><span>'+w.length+' open</span><small>'+esc(next?.due?dateLabel(next.due):"No due date")+'</small></div><span class="matter-arrow">'+icon("chevron")+'</span></button>'}
function dueKey(v){if(!v)return "";const d=new Date(v);return Number.isFinite(d.getTime())?d.toISOString().slice(0,10):""}
function manilaDay(){const p=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Manila",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());return ["year","month","day"].map(x=>p.find(y=>y.type===x)?.value).join("-")}
function addDays(key,n){const d=new Date(key+"T00:00:00Z");return new Date(d.getTime()+n*86400000).toISOString().slice(0,10)}
function weekStart(){const t=manilaDay(),d=new Date(t+"T00:00:00Z");return addDays(t,-((d.getUTCDay()+6)%7)+weekOffset*7)}
function weekStrip(items){const t=manilaDay(),start=weekStart(),chosen=agendaDay||t;return '<div class="week-strip" aria-label="Select schedule date">'+Array.from({length:7},(_,i)=>{const key=addDays(start,i),n=new Date(key+"T00:00:00Z"),count=items.filter(w=>dueKey(w.due)===key).length;return '<button class="week-day '+(key===t?"current ":"")+(chosen===key?"chosen":"")+'" data-act="agenda-day" data-id="'+key+'" aria-pressed="'+(chosen===key)+'" aria-label="'+esc(dateLabel(key)+", "+count+" due items")+'"><span>'+new Intl.DateTimeFormat("en",{weekday:"short",timeZone:"UTC"}).format(n)+'</span><strong>'+n.getUTCDate()+'</strong><i class="'+(count?"has-work":"")+'"></i></button>'}).join("")+'</div>'}
function timeLabel(s){if(!s)return "";const [h,m]=String(s).split(":").map(Number);return (h%12||12)+":"+String(m).padStart(2,"0")+" "+(h<12?"AM":"PM")}
function matterRef(m){return m?.file_ref||String(m?.id||"").slice(0,8).toUpperCase()}
function shortDate(s){const d=new Date(s);return s&&Number.isFinite(d.getTime())?new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",timeZone:"UTC"}).format(d):""}
function sortedWork(w){return w.slice().sort((a,b)=>(dueKey(a.due)||"9999").localeCompare(dueKey(b.due)||"9999")||String(a.scheduled_start||"99:99").localeCompare(String(b.scheduled_start||"99:99")))}
function dueLabel(v){
 const k=dueKey(v),t=manilaDay();
 if(!k)return ["No due date",""];
 if(k===t)return ["Today","due-today"];
 if(k<t)return ["Overdue · "+dateLabel(k),"overdue"];
 return [dateLabel(k),""];
}
function deskEntries(){
 const w=sortedWork(openWork()).filter(x=>!["note","contact"].includes(x.kind)),i=pending();
 const all=[...w.map(x=>({key:"w:"+x.id,type:"work",id:x.id,title:x.label,detail:matterName(x.matter),record:x,kind:x.kind,due:dueKey(x.due)})),...i.map(x=>({key:"i:"+x.id,type:"inquiry",id:x.id,title:x.name,detail:x.summary,record:x,kind:"inquiry",due:""}))];
 const today=manilaDay();
 const weight=x=>x.type==="inquiry"?2:x.due&&x.due<=today?0:x.record.status==="unconfirmed"?1:3;
 all.sort((a,b)=>weight(a)-weight(b)||(a.due||"9999").localeCompare(b.due||"9999")||a.title.localeCompare(b.title));
 return all;
}
function deskCounts(entries){const t=manilaDay();return {all:entries.length,today:entries.filter(x=>x.type==="work"&&x.due&&x.due<=t).length,intake:entries.filter(x=>x.type==="inquiry").length,upcoming:entries.filter(x=>x.type==="work"&&(!x.due||x.due>t)).length}}
function visibleDesk(entries){const t=manilaDay();return entries.filter(x=>deskFilter==="all"||(deskFilter==="intake"?x.type==="inquiry":deskFilter==="today"?x.type==="work"&&x.due&&x.due<=t:x.type==="work"&&(!x.due||x.due>t)))}
function deskState(x){if(x.type==="inquiry")return stageLabel(x.record);const w=x.record;return [w.status==="unconfirmed"?"Confirm deadline":w.status==="confirmed"?"Confirmed":w.status==="checked out"?"Checked out":"Open",w.status==="unconfirmed"?"pending":w.status==="confirmed"?"":"closed"]}
function deskRow(x){
 const [label,cls]=deskState(x),[due,dueCls]=dueLabel(x.due),current=deskSelection===x.key;
 const ico=x.kind==="inquiry"?"inbox":x.kind==="deadline"?"calendar":x.kind==="folder"?"folder":x.kind==="callback"?"users":"check";
 return '<button class="desk-row '+(current?"selected":"")+'" data-act="desk-select" data-id="'+esc(x.key)+'" aria-pressed="'+current+'"><span class="queue-type '+(x.type==="inquiry"?"type-inquiry":"")+'">'+icon(ico)+'</span><span class="queue-main"><strong>'+esc(x.title)+'</strong><small>'+esc(x.detail)+'</small></span><span class="queue-state">'+status(label,cls)+'</span><span class="queue-due '+dueCls+'">'+(x.type==="inquiry"?"—":esc(due))+'</span>'+icon("chevron")+'</button>'
}
function fieldRow(label,value){return '<div class="inspector-field"><dt>'+esc(label)+'</dt><dd>'+esc(value||"—")+'</dd></div>'}
function deskInspector(x){
 if(!x)return '<div class="inspector-empty"><span class="queue-type">'+icon("check")+'</span><h3>Nothing selected</h3><p>Choose a scheduled item or decision.</p></div>';
 const [label,cls]=deskState(x),r=x.record;
 if(x.type==="inquiry")return '<div class="inspector-detail"><p class="eyebrow">ATTORNEY DECISION</p><h2>'+esc(r.name)+'</h2>'+status(label,cls)+'<p class="inspector-summary">'+esc(r.summary)+'</p><dl>'+fieldRow("Contact",r.email)+fieldRow("Other party",r.other_party)+fieldRow("Conflict",r.conflict||"Awaiting review")+fieldRow("Engagement",r.engagement||"Awaiting decision")+'</dl><div class="inspector-actions">'+btn("Review inquiry","review",x.id,true,"arrow")+'</div><p class="inspector-note">Conflict clearance and engagement approval are required before a matter can be opened.</p></div>';
 const m=matters().find(y=>y.id===r.matter),checks=Array.isArray(r.checklist)?r.checklist:[],action=r.status==="unconfirmed"?"Confirm deadline":r.kind==="folder"?(r.status==="checked out"?"Return folder":"Check out"):"Mark complete",timed=!!r.scheduled_start;
 const state=r.status==="in progress"?"In progress":r.status==="open"&&timed?"Scheduled":label;
 return '<div class="inspector-detail reference-inspector"><p class="eyebrow">WORK ITEM</p><h2>'+esc(r.label)+'</h2>'+status(state,r.status==="unconfirmed"?"pending":"")+'<div class="reference-meta">'+icon("clock")+'<div><strong>'+esc(timed?timeLabel(r.scheduled_start)+" – "+timeLabel(r.scheduled_end):r.due?dateLabel(r.due):"No due date")+'</strong><small>'+esc(r.due?new Intl.DateTimeFormat("en-US",{weekday:"long",month:"long",day:"numeric",timeZone:"UTC"}).format(new Date(dueKey(r.due)+"T00:00:00Z")):"Unscheduled")+'</small></div></div>'+(m?'<div class="reference-meta">'+icon("folder")+'<div><strong>'+esc(m.title)+'</strong><small>'+esc(matterRef(m))+'</small></div></div>':"")+'<div class="reference-sep"></div><h3>Working checklist</h3>'+(checks.length?checks.map((c,i)=>'<button class="checklist-item '+(c.checked?"checked":"")+'" data-act="work-check" data-id="'+esc(r.id+":"+i)+'" aria-pressed="'+!!c.checked+'" '+(r.status==="done"?"disabled":"")+'><span class="check-circle">'+(c.checked?icon("check"):"")+'</span><span>'+esc(c.label)+'</span></button>').join(""):'<p class="reference-note">No checklist recorded.</p>')+'<div class="reference-sep"></div><h3>Next step</h3><p class="reference-note">'+esc(r.next_step||r.source||"Review the recorded work item.")+'</p><div class="inspector-actions">'+(m?'<button class="btn primary" data-act="matter" data-id="'+esc(m.id)+'">Open working file '+icon("arrow")+'</button>':"")+btn(action,"update-work",r.id,!m,r.status==="unconfirmed"?"calendar":"check")+'</div>'+(r.status==="unconfirmed"?'<p class="inspector-note">Confirm the date against its source before relying on it.</p>':"")+'</div>'
}
function compactMatter(m){
 const work=sortedWork(openWork().filter(w=>w.matter===m.id)),next=work[0];
 return '<button class="recent-row" data-act="matter" data-id="'+esc(m.id)+'"><span class="queue-type">'+icon("brief")+'</span><span><strong>'+esc(m.title)+'</strong><small>'+work.length+' open '+(work.length===1?"action":"actions")+'</small></span><span class="recent-due">'+esc(next?.due?dueLabel(next.due)[0]:"No due date")+'</span>'+icon("chevron")+'</button>'
}
function decisionEntries(){return deskEntries().filter(x=>x.type==="inquiry"?x.record.conflict!=="decline"&&x.record.engagement!=="declined":x.record.status==="unconfirmed")}
function scheduleEntries(){return deskEntries().filter(x=>x.type==="work"&&x.record.status!=="unconfirmed")}
function scheduleRow(x){
 const r=x.record,m=matters().find(m=>m.id===r.matter),active=deskSelection===x.key,[due,cls]=dueLabel(x.due);
 const when=r.scheduled_start?(agendaMode==="week"?shortDate(x.due)+" · ":"")+timeLabel(r.scheduled_start):x.due===manilaDay()?"Today":x.due?shortDate(x.due):"No date";
 const detail=r.label==="Consultation preparation"&&r.source==="Review the initial request"?"Intake · "+r.source:(m?matterRef(m):x.detail)+" · "+(r.source||"Work item");
 return '<button class="agenda-line '+(active?"active":"")+'" data-act="desk-select" data-id="'+esc(x.key)+'" aria-pressed="'+active+'"><span class="agenda-time '+cls+'">'+esc(when)+'</span><span class="agenda-dot"></span><span class="agenda-event"><strong>'+esc(x.title)+'</strong><small>'+esc(detail)+'</small></span>'+icon("chevron")+'</button>'
}
function decisionRow(x){
 const [label]=deskState(x),active=deskSelection===x.key,r=x.record,m=matters().find(m=>m.id===r.matter);
 return '<button class="decision-line '+(active?"active":"")+'" data-act="desk-select" data-id="'+esc(x.key)+'" aria-pressed="'+active+'"><span class="decision-icon">'+icon(x.type==="inquiry"?"inbox":"calendar")+'</span><span class="decision-text"><strong>'+esc(x.type==="inquiry"?"Review engagement request":r.label)+'</strong><small>'+esc(x.type==="inquiry"?"Intake · "+(r.conflict==="clear"?"Engagement approval required":"Conflict review required"):(m?matterRef(m):x.detail)+" · Check the source record")+'</small></span><span class="decision-action">Review</span>'+icon("chevron")+'</button>'
}
function today(){
 const all=deskEntries(),schedule=scheduleEntries(),decisions=decisionEntries().slice().sort((a,b)=>(a.type==="inquiry"?0:1)-(b.type==="inquiry"?0:1)),t=manilaDay(),day=agendaDay||t,start=weekStart(),end=addDays(start,6);
 const rows=schedule.filter(x=>x.due&&(agendaMode==="week"?x.due>=start&&x.due<=end:x.due===day)).sort((a,b)=>a.due.localeCompare(b.due)||String(a.record.scheduled_start||"99:99").localeCompare(String(b.record.scheduled_start||"99:99")));
 const overdue=day===t&&agendaMode==="day"?schedule.filter(x=>x.due&&x.due<t):[],unscheduled=day===t&&agendaMode==="day"?schedule.filter(x=>!x.due):[];
 const candidates=[...overdue,...rows,...unscheduled,...decisions];
 if(!candidates.some(x=>x.key===deskSelection))deskSelection=(rows.find(x=>x.record.status==="in progress")||candidates[0])?.key||"";
 const picked=all.find(x=>x.key===deskSelection);
 const title=day===t?"Today":new Intl.DateTimeFormat("en",{weekday:"long",month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(day+"T00:00:00Z"));
 const segment='<div class="segmented" role="group" aria-label="Schedule range">'+["day","week"].map(k=>'<button data-act="agenda-mode" data-id="'+k+'" aria-pressed="'+(agendaMode===k)+'" class="'+(agendaMode===k?"active":"")+'">'+(k==="day"?"Day":"Week")+'</button>').join("")+'</div>';
 const inspector='<aside class="desk-inspector apple-inspector" id="desk-inspector" tabindex="-1"><header class="inspector-top"><span>'+icon("panel")+' Details</span><button class="icon-button item-options" data-act="item-options" aria-label="Item options">'+icon("more")+'</button><button class="icon-button detail-close" data-act="detail-close" aria-label="Back to schedule">'+icon("back")+'</button></header>'+deskInspector(picked)+'<div class="inspector-footer">'+icon("lock")+' Local workspace</div></aside>';
 return '<div class="apple-desk '+(mobileDetail?"detail-open":"")+'"><div class="apple-day"><div class="day-heading"><div><p class="date-label">'+esc(day===t?todayDate():dateLabel(day))+'</p><h1>'+esc(title)+'</h1><p>Your schedule and decisions, in one place.</p></div><button class="mobile-add" data-act="new-item" aria-label="New item">'+icon("plus")+'</button></div><div class="datebar">'+weekStrip(schedule.map(x=>x.record))+'<div class="date-control"><button data-act="shift-week" data-id="-1" aria-label="Previous week">'+icon("left")+'</button><button data-act="shift-week" data-id="1" aria-label="Next week">'+icon("chevron")+'</button></div></div><section class="schedule-section"><header class="apple-section-head"><h2>Schedule</h2>'+segment+'</header><div class="agenda-list">'+(overdue.length?'<p class="schedule-group">Overdue</p>'+overdue.map(scheduleRow).join(""):"")+(rows.length?rows.map(scheduleRow).join(""):'<div class="calm-empty">'+icon("calendar")+'<span>No work due '+(agendaMode==="week"?"this week":"on this date")+'.</span></div>')+(unscheduled.length?'<p class="schedule-group">Without a due date</p>'+unscheduled.map(scheduleRow).join(""):"")+'</div></section><section class="decision-section"><header class="apple-section-head"><h2>Needs a decision</h2><button class="text-link" data-act="nav" data-id="intake">Review all '+icon("arrow")+'</button></header><div class="apple-decisions">'+(decisions.length?decisions.map(decisionRow).join(""):'<p class="calm-empty">No pending decisions.</p>')+'</div></section><div class="local-review-note">'+icon("shield")+'<span>Local sample records only · No confidential information</span></div></div>'+inspector+'</div>'
}
function intakePage(){
 const all=model.inquiries||[],counts={pending:all.filter(i=>!i.converted).length,all:all.length,converted:all.filter(i=>i.converted).length},visible=all.filter(i=>intakeFilter==="all"||(intakeFilter==="converted"?i.converted:!i.converted)),tabs=[["pending","Needs review"],["all","All inquiries"],["converted","Opened matters"]];
 return pagehead("CLIENT REQUESTS","Intake","Review the parties and record the engagement decision.",btn("New inquiry","inquiry","",true,"plus"))+'<section class="register-panel"><div class="filter-bar" role="group" aria-label="Filter inquiries">'+tabs.map(([k,n])=>'<button class="filter-tab '+(intakeFilter===k?"selected":"")+'" data-act="intake-filter" data-id="'+k+'" aria-pressed="'+(intakeFilter===k)+'">'+n+' <span>'+counts[k]+'</span></button>').join("")+'</div><div class="register-head intake-head"><span>CONTACT & REQUEST</span><span>OTHER PARTY</span><span>REVIEW STATUS</span><span></span></div><div class="intake-detail">'+(visible.length?visible.map(i=>{const [label,cls]=stageLabel(i);return '<article class="intake-card"><div class="register-person"><span class="decision-letter">'+esc((i.name||"I").trim().split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase())+'</span><div><h2>'+esc(i.name)+'</h2><p>'+esc(i.summary)+'</p><small>'+esc(i.email||"No email")+'</small></div></div><div class="register-other">'+esc(i.other_party||"—")+'</div><div class="register-state">'+status(label,cls)+'</div><div class="register-action">'+(i.converted?btn("View matters","nav","matters",false,"arrow"):btn("Review inquiry","review",i.id,false,"arrow"))+'</div></article>'}).join(""):empty("No inquiries match this view."))+'</div></section>'
}
function filteredMatters(){const term=matterFilter.trim().toLowerCase();return matters().filter(m=>!term||[m.title,m.id,...openWork().filter(w=>w.matter===m.id).map(w=>w.label)].join(" ").toLowerCase().includes(term))}
function authorizedFiles(id){return (model.workingDocuments||[]).filter(f=>f.matter===id).map(f=>({...f,mime:"text/plain",working:true,local:false})).concat((model.files||[]).filter(f=>f.matter===id).map(f=>({...f,local:false})),[...(stagedFiles.get(id)||[])].map(f=>({...f,local:true})))}
function disposeStaged(){for(const list of stagedFiles.values())for(const f of list)URL.revokeObjectURL(f.url);stagedFiles.clear();documentId=""}
function matterListBody(){
 const list=filteredMatters();
 if(!list.length)return empty(matterFilter?"No matters match your search.":"Review intake and approve engagement to open a matter.");
 return list.map(m=>'<button class="file-item '+(route==="matter"&&selected===m.id?"active":"")+'" data-act="matter" data-id="'+esc(m.id)+'"><span>'+icon("folder")+'</span><span><strong>'+esc(m.title)+'</strong><small>'+esc(matterRef(m))+'</small><small>'+esc(shortDate(m.created_at)+(m.category?" · "+m.category:""))+'</small></span>'+icon("chevron")+'</button>').join("")
}
function matterIndex(){
 return '<aside class="matter-index"><header><div><h2>Matters</h2><p id="matter-count">'+filteredMatters().length+' of '+matters().length+' working files</p></div><button class="icon-button" data-act="nav" data-id="intake" aria-label="Start from intake">'+icon("plus")+'</button></header><label class="file-search">'+icon("search")+'<input id="matter-filter" type="search" placeholder="Find a matter" aria-label="Filter assigned matters" value="'+esc(matterFilter)+'"></label><p class="file-label">Assigned to you</p><div class="file-list" id="matter-results">'+matterListBody()+'</div></aside>'
}
function mattersPage(){return '<div class="file-workspace file-register">'+matterIndex()+'<section class="file-welcome"><span class="large-file-icon">'+icon("folder")+'</span><h1>Matters</h1><p>Select a matter to open its working file.</p>'+btn("Review intake","nav","intake",false,"arrow")+'</section></div>'}

function workingText(s){return String(s||"").split(/\n\s*\n/).filter(Boolean).map(block=>block.startsWith("# ")?'<h3>'+esc(block.slice(2))+'</h3>':'<p>'+esc(block).replace(/==([^=\n]+)==/g,"<mark>$1</mark>").replace(/\n/g,"<br>")+'</p>').join("")}
function documentPreview(m,f){
 if(f?.working)return '<div class="document-toolbar"><span>'+icon("files")+esc(f.name)+'</span><div><button data-act="doc-zoom" data-id="-10" aria-label="Zoom out">'+icon("minus")+'</button><span>'+docZoom+'%</span><button data-act="doc-zoom" data-id="10" aria-label="Zoom in">'+icon("plus")+'</button><button data-act="edit-document" data-id="'+esc(f.id)+'" aria-label="Edit working document">'+icon("note")+'</button></div></div><div class="document-canvas reference-canvas"><article class="document-paper stored-paper" style="zoom:'+docZoom/100+'"><p class="paper-mark">CALIBUGAN · WORKING FILE</p><h2>'+esc(f.name)+'</h2><p class="paper-reference">'+esc(matterRef(m))+' / ATTORNEY REVIEW</p>'+workingText(f.body)+'<footer>Local working document · Not an actual client record.</footer></article></div><div class="document-bottom"><span>Working text</span><span>Internal working file</span></div>';

 if(!f)return '<div class="document-empty"><span class="large-file-icon">'+icon("files")+'</span><h2>No documents attached</h2><p>Attach a sample PDF or image to review it here. Google Workspace is not connected.</p>'+btn("Attach a file","scan",m.id,true,"scan")+'</div>';
 const local=f.local,url=local?f.url:"";
 return '<div class="document-toolbar"><span>'+icon("files")+esc(f.name)+'</span><div><button data-act="doc-zoom" data-id="-10" aria-label="Zoom out">'+icon("minus")+'</button><span>'+docZoom+'%</span><button data-act="doc-zoom" data-id="10" aria-label="Zoom in">'+icon("plus")+'</button></div></div><div class="document-canvas">'+(local&&f.mime.startsWith("image/")?'<div class="document-paper image-paper" style="width:'+docZoom+'%;max-width:'+Math.round(560*docZoom/100)+'px"><img src="'+esc(url)+'" alt="'+esc(f.name)+'"></div>':local&&f.mime==="application/pdf"?'<div class="document-paper pdf-paper" style="width:'+docZoom+'%"><iframe title="'+esc(f.name)+'" src="'+esc(url)+'" sandbox=""></iframe><p>Browser PDF support varies. Use Open file if the document is not displayed.</p><a class="btn" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">Open file</a></div>':'<div class="document-paper metadata-paper"><p class="paper-mark">CALIBUGAN · DOCUMENT RECORD</p><h2>'+esc(f.name)+'</h2><p>'+esc(f.mime||"Linked file")+'</p><p>This is a linked-file record. Its contents cannot be retrieved until the authorized Google Workspace connection is configured.</p></div>')+'</div>'
}
function workingFile(m,tasks,notes){
 const open=tasks.filter(x=>x.status!=="done"),inquiry=(model.inquiries||[]).find(x=>x.id===m.inquiry);
 return '<div class="document-canvas working-canvas"><article class="document-paper"><p class="paper-mark">CALIBUGAN · WORKING FILE</p><h2>'+esc(m.title)+'</h2><p class="paper-reference">'+esc(m.id.slice(0,8).toUpperCase())+' · Opened '+esc(dateLabel(m.created_at))+'</p>'+(inquiry?.summary?'<h3>Intake summary</h3><p>'+esc(inquiry.summary)+'</p>':'')+'<h3>Open actions</h3>'+(open.length?'<ol>'+open.map(w=>'<li><strong>'+esc(w.label)+'</strong><span>'+esc([w.due?dateLabel(w.due):"No due date",w.status,w.source].filter(Boolean).join(" · "))+'</span></li>').join("")+'</ol>':'<p>No open actions.</p>')+'<h3>Working notes</h3>'+(notes.length?notes.map(n=>'<p>'+esc(n.label)+(n.source?' · '+esc(n.source):"")+'</p>').join(""):'<p>No internal notes recorded.</p>')+'<footer>Generated from the current working file. Local sample records only.</footer></article></div>'
}
function matterPage(){
 const m=matters().find(x=>x.id===selected);if(!m)return pagehead("Matter","Matter unavailable","The requested matter is unavailable in this workspace.",btn("Back to matters","nav","matters"));
 const work=(model.work||[]).filter(x=>x.matter===m.id),notes=work.filter(x=>x.kind==="note"||x.kind==="contact"),tasks=sortedWork(work.filter(x=>x.kind!=="note"&&x.kind!=="contact")),grants=(model.grants||[]).filter(x=>x.matter===m.id),files=authorizedFiles(m.id);
 if(!files.some(f=>f.id===documentId))documentId=files[0]?.id||"";
 const f=files.find(x=>x.id===documentId);
 const tabs=[["overview","Overview"],["files","Documents"],["timeline","Timeline"],["work","Tasks"],["notes","Notes"],["updates","Client updates"]];
 const workPanel=section("Next actions & deadlines",tasks.length?tasks.map(workRow).join(""):'<p class="quiet-row">No work items.</p>',btn("Add work item","add-work",m.id,true,"plus"));
 const notesPanel=section("Notes & contacts",notes.length?notes.map(workRow).join(""):'<p class="quiet-row">No notes recorded.</p>',btn("Record a note","add-note",m.id));
 const releasesPanel=section("Client visibility",grants.length?grants.map(g=>listRow("mail",g.recipient,g.audience+(g.revoked?" · Revoked":" · Active"),g.revoked?"":btn("Revoke","revoke",g.id),status(g.revoked?"Revoked":"Released",g.revoked?"closed":""))).join(""):'<p class="quiet-row">No client updates released for this matter.</p>',btn("Release client update","release",m.id,true,"mail"));
 const timeline=section("Timeline",'<div class="timeline-created">'+dateChip(m.created_at)+'<div><strong>Matter opened</strong><p>'+esc(dateLabel(m.created_at))+'</p></div></div>'+sortedWork(work.filter(w=>w.due)).map(workRow).join(""));
 const fileChooser=files.length?'<div class="mobile-file-picker"><label>Document <select id="mobile-document" aria-label="Select attached document">'+files.map(d=>'<option value="'+esc(d.id)+'"'+(d.id===documentId?" selected":"")+'>'+esc(d.name)+'</option>').join("")+'</select></label>'+(f?.local?btn("Remove attachment","remove-document",f.id,false):"")+'</div>':"";
 const main=matterTab==="files"?fileChooser+documentPreview(m,f):matterTab==="overview"?workingFile(m,tasks,notes):'<div class="matter-tab-content">'+(matterTab==="work"?workPanel:matterTab==="notes"?notesPanel:matterTab==="timeline"?timeline:releasesPanel)+'</div>';
 const docs=files.length?files.map(d=>'<button class="document-list-row '+(d.id===documentId&&matterTab==="files"?"active":"")+'" data-act="select-document" data-id="'+esc(d.id)+'"><span class="document-type '+(d.working?"text-document":"")+'">'+esc(d.working?"TEXT":(d.mime||"").includes("pdf")?"PDF":(d.mime||"").startsWith("image/")?"IMG":"FILE")+'</span><span><strong>'+esc(d.name)+'</strong><small>'+esc(d.working?shortDate(d.updated_at)+" · Text":d.local?"Temporary local file":d.mime||"Linked file")+'</small></span>'+icon("chevron")+'</button>').join(""):'<p class="inspector-muted">No working documents.</p>';
 const updated=files.filter(d=>d.updated_at).map(d=>d.updated_at).sort((a,b)=>new Date(b)-new Date(a))[0]||m.created_at;
 return '<div class="file-workspace matter-open">'+matterIndex()+'<section class="matter-file"><header class="file-header"><button class="mobile-back text-link" data-act="nav" data-id="matters">'+icon("back")+' Matters</button><div class="file-heading-top"><p class="date-label">'+esc(matterRef(m))+'</p><button class="icon-button matter-options" data-act="matter-options" data-id="'+esc(m.id)+'" aria-label="Matter actions">'+icon("more")+'</button></div><h1>'+esc(m.title)+'</h1><div class="file-meta">'+status("Assigned")+(m.category?'<span>'+esc(m.category)+'</span>':"")+'<span>Last updated '+esc(shortDate(updated))+'</span></div></header><nav class="matter-tabs" aria-label="Matter sections">'+tabs.map(([k,n])=>'<button class="filter-tab '+(matterTab===k?"selected":"")+'" data-act="matter-tab" data-id="'+k+'" aria-pressed="'+(matterTab===k)+'">'+n+'</button>').join("")+'</nav><div class="file-body">'+main+'</div></section><aside class="file-inspector"><div class="file-inspector-title"><h2>Documents</h2><button class="icon-button" data-act="create-document" data-id="'+esc(m.id)+'" aria-label="New working document">'+icon("plus")+'</button></div><div class="document-list">'+docs+'</div><div class="inspector-separator"></div><h3>Review notes</h3><p class="inspector-muted">'+esc(f?.review_note||"Record document review notes in the working file.")+'</p><div class="inspector-buttons">'+btn("Record a note","add-note",m.id,true,"note")+btn("Attach a file","scan",m.id,false,"scan")+(f?.local&&matterTab==="files"?btn("Remove attachment","remove-document",f.id,false):"")+'</div><div class="inspector-separator"></div><h3>Access</h3><p class="inspector-muted">Internal working file. Client sharing requires authorized access and explicit release.</p><div class="inspector-footer">'+icon("lock")+' Local workspace</div></aside></div>'
}
function calendarPage(){
 const w=sortedWork(model.work||[]),t=manilaDay(),isOpen=x=>x.status!=="done",tabs=[["open","Open"],["today","Today"],["overdue","Overdue"],["completed","Completed"]],rows=w.filter(x=>calendarFilter==="completed"?!isOpen(x):isOpen(x)&&(calendarFilter==="today"?dueKey(x.due)===t:calendarFilter==="overdue"?dueKey(x.due)&&dueKey(x.due)<t:true));
 return pagehead("SCHEDULE","Calendar & actions","Confirm legal deadlines against their source before relying on them.",btn("Add action","add-work","",true,"plus"))+'<div class="filter-bar" role="group" aria-label="Filter calendar">'+tabs.map(([k,n])=>'<button class="filter-tab '+(calendarFilter===k?"selected":"")+'" data-act="calendar-filter" data-id="'+k+'" aria-pressed="'+(calendarFilter===k)+'">'+n+'</button>').join("")+'</div>'+section(calendarFilter==="completed"?"Completed work":calendarFilter==="today"?"Due today":calendarFilter==="overdue"?"Overdue work":"Open work",rows.length?rows.map(workRow).join(""):'<p class="quiet-row">No items in this view.</p>')
}
function docsPage(){
 const f=matters().flatMap(m=>authorizedFiles(m.id).map(x=>({...x,matter:m.id})));
 return pagehead("Working files","Documents","Find documents by matter.",btn("Attach a file","scan","",true,"scan"))+section("Working documents",f.length?f.map(x=>listRow("files",x.name,matterName(x.matter)+" · "+(x.local?"Temporary local file":x.mime||"Linked file"),btn("Open matter","matter",x.matter,false,"arrow"))).join(""):'<p class="quiet-row">No attached or linked documents.</p>')+section("Document preparation",openWork().filter(w=>/document|draft|review|prepare/i.test(w.label)).map(workRow).join("")||'<p class="quiet-row">No preparation tasks.</p>')
}
function notesPage(){const notes=(model.work||[]).filter(w=>w.kind==="note"||w.kind==="contact");return pagehead("Working files","Notes","Internal notes and contact records.",btn("Record a note","add-note","",true,"note"))+section("Notes & contacts",notes.length?notes.map(w=>listRow("note",w.label,matterName(w.matter)+(w.source?" · "+w.source:""),btn("Open matter","matter",w.matter,false,"arrow"))).join(""):'<p class="quiet-row">No notes recorded.</p>')}
function releasesPage(){return pagehead("Client communication","Client updates","Manage shared updates and revoke access when needed.",btn("Client view","client","",true,"users"))+section("Shared updates",(model.grants||[]).length?model.grants.map(g=>listRow("mail",g.recipient,matterName(g.matter)+" · "+g.audience,g.revoked?"":btn("Revoke","revoke",g.id),status(g.revoked?"Revoked":"Released",g.revoked?"closed":""))).join(""):'<p class="quiet-row">No updates have been shared.</p>')+section("Share an update",matters().map(m=>listRow("brief",m.title,"Choose a recipient and write an update.",btn("Release update","release",m.id))).join("")||'<p class="quiet-row">Create a matter first.</p>')}
function settingsPage(){return pagehead("PREFERENCES","Workspace settings","Manage this local review workspace.")+section("Workspace data",listRow("export","Export records","Download the current authorized records as JSON.",btn("Export records","export","",false,"export"))+listRow("refresh","Reset workspace","Clear the locally stored records and restore the sample files.",btn("Reset workspace","reset"))+listRow("globe","Attorney profile","View office access information.",btn("Open profile","site")))+section("Account & connections",listRow("shield","Authentication","Live account sign-in has not been configured.")+listRow("folder","Google Workspace","Not connected. The office must authorize its own account.")+listRow("files","Record storage","Local, temporary records only. Real client information must not be entered."))
}
function clientPage(){
 const shared=model.shared||[];
 return '<div class="client-site"><header class="client-top"><button class="brand-button" data-act="site" aria-label="Calibugan home">'+brand("Client space")+'</button><div class="row wrap">'+btn("Office workspace","office","",false,"back")+'</div></header><main class="client-shell" id="content"><header class="client-intro"><p class="section-index">CLIENT SPACE</p><h1>Your legal matters</h1><p>Review the updates that have been shared with this client.</p></header><div class="client-layout"><section class="client-updates"><div class="client-summary"><h2>Updates</h2><span>'+shared.length+' '+(shared.length===1?"message":"messages")+'</span></div><div class="client-timeline">'+(shared.length?shared.map(x=>'<article class="client-entry"><div class="timeline-pin">'+icon("mail")+'</div><div class="client-entry-body"><div class="row spread"><p class="eyebrow">'+esc(dateLabel(x.created_at)||"Shared update")+'</p>'+status("Shared")+'</div><p class="client-message">'+esc(x.body)+'</p><p class="notice">Matter · '+esc(String(x.matter||"").slice(0,8).toUpperCase())+'</p></div></article>').join(""):'<div class="empty">No updates have been shared.</div>')+'</div></section><aside class="client-aside"><div class="client-privacy">'+icon("shield")+'<div><strong>Shared information only</strong><p>Internal office records are not shown in this view.</p></div></div><div class="client-privacy">'+icon("users")+'<div><strong>Access status</strong><p>Local review records. Live client sign-in is not enabled.</p></div></div><button class="text-link" data-act="site">'+icon("back")+' Back to website</button></aside></div></main></div>'
}
function render(){
 if(route==="site"){document.title="Calibugan | Attorney-at-law";$("app").innerHTML=site();return}
 if(!context){$("app").innerHTML='<main class="loading" id="content"><div class="loading-brand">'+brand("Legal office")+'</div><div class="load-track"><i></i></div><p>Opening workspace…</p></main>';return}
 if(route==="client"){document.title="Calibugan | Client space";$("app").innerHTML=clientPage();return}
 if(context.role!=="lawyer"){go("client");return}
 const pages={today,intake:intakePage,matters:mattersPage,matter:matterPage,calendar:calendarPage,documents:docsPage,releases:releasesPage,settings:settingsPage,notes:notesPage};
 $("app").innerHTML=shell((pages[route]||today)());document.title="Calibugan | Legal office"
}
function modal(title,body,kicker="Legal office"){returnFocus=document.activeElement;$("modal-content").innerHTML='<div class="modal-inner"><header class="modal-head"><div><p class="eyebrow">'+esc(kicker)+'</p><h2 id="modal-title">'+esc(title)+'</h2></div><button class="x" type="button" data-act="close" aria-label="Close dialog">×</button></header>'+body+'</div>';if(!$("modal").open)$("modal").showModal()}
function closeModal(){if($("modal").open)$("modal").close()}
$("modal").addEventListener("close",()=>{if(returnFocus?.isConnected)returnFocus.focus()});
const field=(label,name,type="text",val="",required=true,options=null)=>{
 let control=options?'<select name="'+esc(name)+'" '+(required?"required":"")+'>'+options.map(([v,l])=>'<option value="'+esc(v)+'"'+(v===val?" selected":"")+'>'+esc(l)+'</option>').join("")+'</select>':type==="textarea"?'<textarea name="'+esc(name)+'" '+(required?"required":"")+' maxlength="1200">'+esc(val)+'</textarea>':'<input name="'+esc(name)+'" type="'+esc(type)+'" value="'+esc(val)+'" '+(required?"required":"")+' maxlength="180">';
 return '<label>'+esc(label)+control+'</label>'
};
function form(title,fields,submit,handler,description=""){
 modal(title,(description?'<p class="notice" style="margin-bottom:16px">'+esc(description)+'</p>':"")+'<form class="form" id="entry">'+fields+'<output role="status"></output><div class="row"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">'+esc(submit)+'</button></div></form>');
 $("entry").onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,b=f.querySelector('[type="submit"]');b.disabled=true;try{const result=await handler(Object.fromEntries(new FormData(f)));if(result!==false)closeModal()}catch(err){f.querySelector("output").textContent=err.message||"The request failed."}finally{b.disabled=false}}
}
async function inquiry(){
 form("New inquiry",field("Contact name","name","text","Alex Sample")+field("Email address (.test only)","email","email","alex.sample@example.test")+field("Other party, if applicable","otherParty","text","Example Company",false)+field("Reason for consultation","summary","textarea","Request to review an agreement.")+'<label class="check"><input type="checkbox" name="consent" required> I confirm that these are sample records only, with no personal or confidential information.</label>',"Save inquiry",async b=>{if(!/^[^@\s]+@[^@\s]+\.test$/i.test(b.email))throw Error("Use an email ending in .test for this workspace.");await ready("lawyer");await demoCall("inquiry",{...b,summary:b.summary.slice(0,600),consent:b.consent==="on",notice:"demo-v1",request:crypto.randomUUID()});await refresh();intakeFilter="pending";flash("Inquiry saved to this workspace.");go("intake")},"This record is saved locally and is not sent to the attorney.")
}
function consultationInfo(){modal("Preparing for a consultation",'<div class="consult-info"><p>Start with a brief, factual description of what you need to discuss.</p><ol><li><strong>Summarize the matter.</strong><span>What happened, and what would you like to understand?</span></li><li><strong>Identify the parties.</strong><span>Record the names involved for a conflict review.</span></li><li><strong>Gather key documents and dates.</strong><span>Keep them available for the attorney to review.</span></li></ol><div class="availability-note">'+icon("shield")+'<p>Online appointments are not open. Do not send personal or confidential material through this website.</p></div></div>',"Consultations")}
function review(id){const i=(model.inquiries||[]).find(x=>x.id===id);if(!i)throw Error("Inquiry unavailable.");
 const [label,cls]=stageLabel(i);
 const active=i.converted?"Opened matter":i.engagement==="approved"&&i.conflict==="clear"?"Open the matter":i.conflict==="clear"?"Decide engagement":"Review potential conflicts";
 modal("Review inquiry",'<div class="review-person"><p class="eyebrow">INQUIRY / '+esc(id.slice(0,8).toUpperCase())+'</p><h3>'+esc(i.name)+'</h3>'+status(label,cls)+'<p>'+esc(i.summary)+'</p><div class="intake-parties"><div><small>Contact</small><span>'+esc(i.email||"Not supplied")+'</span></div><div><small>Other party</small><span>'+esc(i.other_party||"Not supplied")+'</span></div></div></div><div class="review-steps"><div><span class="review-check">'+icon("check")+'</span><p><strong>Inquiry received</strong><small>Initial details recorded</small></p></div><div><span class="review-check '+(i.conflict==="clear"?"complete":"")+'">'+(i.conflict==="clear"?icon("check"):"2")+'</span><p><strong>Conflict decision</strong><small>'+esc(i.conflict||"Awaiting attorney review")+'</small></p></div><div><span class="review-check '+(i.engagement==="approved"?"complete":"")+'">'+(i.engagement==="approved"?icon("check"):"3")+'</span><p><strong>Engagement decision</strong><small>'+esc(i.engagement||"Awaiting approval")+'</small></p></div></div><div class="review-next"><p class="eyebrow">NEXT ACTION</p><h3>'+esc(active)+'</h3><p class="notice">Conflict decisions require attorney review.</p><div class="row wrap">'+(i.converted?btn("View matters","nav","matters",true,"arrow"):i.conflict==="clear"&&i.engagement==="approved"?btn("Create matter","convert",id,true,"plus")+btn("Engagement decision","engage",id)+btn("Record conflict decision","conflict",id):i.conflict==="clear"?btn("Engagement decision","engage",id,true,"arrow")+btn("Record conflict decision","conflict",id)+btn("Search parties","conflict-search",id):btn("Record conflict decision","conflict",id,true,"arrow")+btn("Search parties","conflict-search",id))+'</div></div>',"Intake review")
}
function addWork(id,kind="task"){
 if(!matters().length){flash("Create a matter through reviewed intake first.",true);return}
 form(kind==="note"?"Record a matter note":"Add work item",field("Matter","matter","text",id||matters()[0].id,true,matters().map(m=>[m.id,m.title]))+field("Type","kind","text",kind,true,[["task","Task"],["deadline","Deadline"],["callback","Callback"],["note","Internal note"],["folder","Physical folder"],["contact","Contact"]])+field("Description","label","text","")+field("Source or reference (required for deadline/folder)","source","text","",false)+field("Due date (required for deadline)","due","date","",false)+'<div class="time-field-grid">'+field("Start time (tasks / callbacks)","scheduled_start","time","",false)+field("End time","scheduled_end","time","",false)+'</div>'+field("Working checklist (one item per line)","checklist","textarea","",false)+field("Next step","next_step","textarea","",false),"Save work item",async b=>{await officeAction("work.add",b);await refresh();render();flash("Work item recorded.")},"Legal deadlines are recorded as unconfirmed until the attorney reviews them.")
}
function release(id){const m=matters().find(x=>x.id===id);if(!m)throw Error("Choose a matter first.");
 form("Release a client update",field("Recipient (.test only)","email","email","client@example.test")+field("Approved update","body","textarea",""),"Release update",async b=>{if(!/^[^@\s]+@[^@\s]+\.test$/i.test(b.email))throw Error("Use a .test email in this workspace.");await officeAction("release.add",{matter:id,audience:"client",...b});await refresh();render();flash("Update shared with the selected recipient.")},"Only this approved text becomes visible to the selected client. Internal records remain private.")
}
function searchDialog(){modal("Find work",' <form class="form"><label>Search assigned matters and inquiries<input id="query" type="search" placeholder="Search by name or description" autocomplete="off"></label></form><div class="result-list" id="results"></div>');const q=$("query");const draw=()=>{const v=q.value.trim().toLowerCase(),found=[...matters().map(m=>({name:m.title,desc:"Matter",act:"matter",id:m.id})),...(model.inquiries||[]).map(i=>({name:i.name,desc:i.summary,act:"review",id:i.id}))].filter(x=>(x.name+" "+x.desc).toLowerCase().includes(v)).slice(0,15);$("results").innerHTML=found.length?found.map(x=>'<button data-act="'+x.act+'" data-id="'+esc(x.id)+'"><strong>'+esc(x.name)+'</strong><p class="small muted">'+esc(x.desc)+'</p></button>').join(""):'<p class="quiet-row">No matching records.</p>'};q.oninput=draw;draw();q.focus()}
function moreDialog(){modal("Workspace options",'<div class="stack">'+navItems.filter(n=>["intake","documents","notes","releases","settings"].includes(n[0])).map(n=>btn(n[2],"nav",n[0],false,n[1])).join("")+btn("Client view","client","",false,"users")+btn("Attorney profile","site","",false,"globe")+'</div>')}
function newItem(){modal("New item",'<div class="new-item-list">'+[["New inquiry","inquiry","inbox"],["Add work item","add-work","check"],["Record a note","add-note","note"],["New working document","create-document","files"],["Scan or attach a file","scan","scan"]].map(([label,a,i])=>'<button data-act="'+a+'" data-id="'+esc(route==="matter"?selected:"")+'">'+icon(i)+'<span>'+label+'</span>'+icon("chevron")+'</button>').join("")+'</div>')}

function documentDialog(id,existing){
 const m=matters().find(x=>x.id===id);
 if(!m&&!matters().length){flash("Open a matter first.",true);return}
 const target=m?.id||matters()[0].id;
 const picker=existing?"":field("Matter","matter","text",target,true,matters().map(x=>[x.id,x.title]));
 form(existing?"Edit working document":"New working document",picker+field("Document title","name","text",existing?.name||"")+field("Working text","body","textarea",existing?.body||"")+field("Review notes","review_note","textarea",existing?.review_note||"",false),"Save document",async b=>{
  const mid=existing?existing.matter:b.matter;
  const r=await officeAction(existing?"document.edit":"document.add",{...b,matter:mid,...(existing?{id:existing.id,expected:new Date(existing.updated_at).toISOString()}: {})});
  await refresh();go("matter",mid);matterTab="files";documentId=r.id;render();flash("Working document saved.")
 },"Local working text only. Use # for headings and ==text== for review highlights. Do not enter confidential information.")
}
function itemOptions(){
 const x=deskEntries().find(e=>e.key===deskSelection);
 if(!x)return;
 if(x.type==="inquiry"){review(x.id);return}
 const w=x.record,buttons=[btn("Open working file","matter",w.matter,false,"folder")];
 if(["task","callback"].includes(w.kind)&&w.status!=="done")buttons.push(btn("Edit schedule","reschedule",w.id,false,"calendar"));
 buttons.push(btn(w.status==="unconfirmed"?"Confirm deadline":"Update work status","update-work",w.id,false,"check"));
 modal("Item options",'<div class="stack">'+buttons.join("")+'</div>')
}
function matterOptions(id){if(!matters().some(m=>m.id===id))return;modal("Matter actions",'<div class="stack">'+btn("Add work item","add-work",id,false,"plus")+btn("New working document","create-document",id,false,"files")+btn("Record a note","add-note",id,false,"note")+btn("Attach a file","scan",id,false,"scan")+btn("Release client update","release",id,false,"mail")+'</div>')}
function reschedule(id){
 const w=(model.work||[]).find(x=>x.id===id);if(!w)throw Error("Work item unavailable.");
 form("Edit schedule",field("Date","due","date",dueKey(w.due),false)+'<div class="time-field-grid">'+field("Start time","scheduled_start","time",String(w.scheduled_start||"").slice(0,5),false)+field("End time","scheduled_end","time",String(w.scheduled_end||"").slice(0,5),false)+'</div>',"Save schedule",async b=>mutate("work.schedule",{...b,matter:w.matter,id:w.id},"Schedule saved."),"Recorded legal deadlines must be confirmed against their sources and cannot be rescheduled here.")
}
function notifications(){const d=decisionEntries();modal("Requires attention",d.length?'<div class="apple-decisions">'+d.map(x=>'<button class="decision-line" data-act="'+(x.type==="inquiry"?"review":"update-work")+'" data-id="'+esc(x.id)+'"><span class="decision-icon">'+icon(x.type==="inquiry"?"inbox":"calendar")+'</span><span class="decision-text"><strong>'+esc(x.title)+'</strong><small>'+esc(deskState(x)[0])+'</small></span>'+icon("chevron")+'</button>').join("")+'</div>':'<p class="quiet-row">No pending decisions.</p>')}
function scanDialog(id){
 if(context?.role!=="lawyer"||!matters().length){flash("Open an assigned matter before attaching a file.",true);return}
 const target=matters().some(m=>m.id===id)?id:matters()[0].id;
 modal("Scan or attach a document",'<p class="notice scan-boundary">Use a fictional or test document only. The selected file stays in this browser tab; it is not uploaded, shared or saved to the office database.</p><form class="form" id="scan-entry">'+field("Matter","matter","text",target,true,matters().map(m=>[m.id,m.title]))+'<div class="scan-choice"><label class="scan-tile">'+icon("scan")+'<strong>Scan / take a photo</strong><span>Use the rear camera on supported phones</span><input id="camera-file" type="file" accept="image/*" capture="environment" aria-label="Take a sample document photo"></label><label class="scan-tile">'+icon("files")+'<strong>Choose a file</strong><span>PDF, PNG, JPEG or WebP · up to 10 MB</span><input id="chosen-file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" aria-label="Choose a sample document"></label></div><div id="scan-preview" class="scan-preview">No file selected</div><label class="check"><input type="checkbox" required name="sample"> This file contains no personal, confidential or real client information.</label><output role="status"></output><div class="row"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit" disabled>Attach to matter</button></div></form>');
 const formEl=$("scan-entry");let picked=null,previewURL="";
 const releasePreview=()=>{if(previewURL){URL.revokeObjectURL(previewURL);previewURL=""}};
 const pick=el=>{releasePreview();picked=el.files?.[0]||null;const out=formEl.querySelector("output"),submit=formEl.querySelector('[type="submit"]');out.textContent="";if(!picked||!["application/pdf","image/png","image/jpeg","image/webp"].includes(picked.type)||picked.size>10*1024*1024||picked.size===0){picked=null;out.textContent="Choose a supported file under 10 MB.";submit.disabled=true;$("scan-preview").textContent="No valid file selected";return}previewURL=URL.createObjectURL(picked);$("scan-preview").innerHTML=(picked.type.startsWith("image/")?'<img src="'+esc(previewURL)+'" alt="Selected sample document">':icon("files"))+'<div><strong>'+esc(picked.name)+'</strong><p>'+Math.ceil(picked.size/1024)+' KB · ready to attach</p></div>';submit.disabled=false};
 $("camera-file").onchange=e=>pick(e.target);$("chosen-file").onchange=e=>pick(e.target);
 $("modal").addEventListener("close",releasePreview,{once:true});
 formEl.onsubmit=async e=>{e.preventDefault();const b=Object.fromEntries(new FormData(formEl)),out=formEl.querySelector("output");if(!picked||!b.sample||context?.role!=="lawyer"||!matters().some(m=>m.id===b.matter)){out.textContent="Choose an assigned matter and confirm this is a sample file.";return}try{await demoCall("context");const entries=stagedFiles.get(b.matter)||[];if(entries.length>=12)throw Error("Maximum 12 temporary attachments per matter.");const file={id:crypto.randomUUID(),name:picked.name.slice(0,160),mime:picked.type,size:picked.size,url:URL.createObjectURL(picked),matter:b.matter};stagedFiles.set(b.matter,[...entries,file]);closeModal();go("matter",b.matter);matterTab="files";documentId=file.id;render();flash("Temporary file attached.")}catch(err){out.textContent=err.message||"The file could not be attached."}};
}
async function mutate(op,b,message){await officeAction(op,b);await refresh();render();flash(message)}
async function dispatch(act,id){
 switch(act){
 case "close":closeModal();return;
 case "site":closeModal();go("site");return;
 case "approach":$("approach")?.scrollIntoView({behavior:"smooth"});return;
 case "profile":$("profile")?.scrollIntoView({behavior:"smooth"});return;
 case "consult-info":consultationInfo();return;
 case "desk-filter":if(["all","today","intake","upcoming"].includes(id)){deskFilter=id;deskSelection="";render();document.querySelector('.desk-tab[data-id="'+id+'"]')?.focus()}return;
 case "desk-select":if(deskEntries().some(x=>x.key===id)){deskSelection=id;mobileDetail=true;render();if(matchMedia("(max-width:760px)").matches)$("desk-inspector")?.focus();else document.querySelector('[data-act="desk-select"][data-id="'+id+'"]')?.focus()}return;
 case "detail-close":mobileDetail=false;render();document.querySelector('[data-act="desk-select"][data-id="'+deskSelection+'"]')?.focus();return;
 case "new-item":newItem();return;
 case "item-options":itemOptions();return;
 case "matter-options":matterOptions(id);return;
 case "reschedule":reschedule(id);return;
 case "create-document":documentDialog(id);return;
 case "edit-document":{const f=(model.workingDocuments||[]).find(d=>d.id===id&&d.matter===selected);if(!f)throw Error("Working document unavailable.");documentDialog(f.matter,f);return}
 case "work-check":{const [wid,indexText]=id.split(":"),index=Number(indexText),w=(model.work||[]).find(z=>z.id===wid),c=w?.checklist?.[index];if(!c)throw Error("Checklist item unavailable.");await mutate("work.check",{matter:w.matter,id:wid,index,checked:!c.checked,expected:c.checked},"Checklist updated.");document.querySelector('[data-act="work-check"][data-id="'+id+'"]')?.focus();return}
 case "notifications":notifications();return;
 case "scan":scanDialog(id);return;
 case "select-document":if(route==="matter"&&authorizedFiles(selected).some(f=>f.id===id)){documentId=id;matterTab="files";docZoom=100;render()}return;
 case "doc-zoom":docZoom=Math.max(60,Math.min(150,docZoom+Number(id||0)));render();return;
 case "remove-document":{const list=stagedFiles.get(selected)||[],file=list.find(f=>f.id===id);if(file){URL.revokeObjectURL(file.url);stagedFiles.set(selected,list.filter(f=>f.id!==id));documentId="";render();flash("Temporary attachment removed.")}return}
 case "agenda-mode":if(["day","week"].includes(id)){agendaMode=id;mobileDetail=false;render()}return;
 case "shift-week":if(["-1","1"].includes(id)){weekOffset+=Number(id);agendaDay=weekStart();mobileDetail=false;render()}return;
 case "desk-select-work":if(deskEntries().some(x=>x.key==="w:"+id)){deskFilter="all";deskSelection="w:"+id;render()}return;
 case "matter-tab":if(["overview","work","notes","files","updates","timeline"].includes(id)){matterTab=id;render();document.querySelector('.matter-tabs [data-id="'+id+'"]')?.focus()}return;
 case "agenda-day":if(/^\d{4}-\d{2}-\d{2}$/.test(id)){agendaDay=id;agendaMode="day";mobileDetail=false;render();document.querySelector('.week-day[data-id="'+agendaDay+'"]')?.focus()}return;
 case "calendar-filter":if(["open","today","overdue","completed"].includes(id)){calendarFilter=id;render();document.querySelector('[data-act="calendar-filter"][data-id="'+id+'"]')?.focus()}return;
 case "office":closeModal();agendaDay="";weekOffset=0;agendaMode="day";mobileDetail=false;if(!context){route="today";render()}await ready("lawyer");go("today");return;
 case "client":closeModal();disposeStaged();if(!context){route="client";render()}await ready("client");go("client");return;
 case "nav":closeModal();await ready("lawyer");if(id==="today"){agendaDay="";weekOffset=0;agendaMode="day";mobileDetail=false}go(id);return;
 case "matter":closeModal();await ready("lawyer");go("matter",id);return;
 case "inquiry":await inquiry();return;
 case "review":review(id);return;
 case "intake-filter":if(["pending","all","converted"].includes(id)){intakeFilter=id;render();document.querySelector('[data-act="intake-filter"][data-id="'+id+'"]')?.focus()}return;
 case "search":searchDialog();return;
 case "more":moreDialog();return;
 case "add-work":addWork(id);return;
 case "add-note":addWork(id,"note");return;
 case "release":release(id);return;
 case "conflict-search":{const i=(model.inquiries||[]).find(x=>x.id===id);form("Search for potential conflicts",field("Party or name","term","text",i?.other_party||i?.name||""),"Search",async b=>{const r=await officeAction("conflict.search",{inquiry:id,term:b.term});const rows=r.candidates.map(x=>'<div class="conflict-result"><strong>'+esc(x.name)+'</strong><p>'+esc(x.other_party||"No other party supplied")+'</p></div>').join("");modal("Potential conflict matches",'<div class="stack"><p class="notice">Search term: '+esc(b.term)+'</p><div>'+(rows||empty("No matching records."))+'</div><p>These are potential matches, not a conflict decision. Human review is still required.</p><div class="row wrap">'+btn("Back to review","review",id,true,"back")+btn("Search again","conflict-search",id)+'</div></div>',"Conflict review");return false;}, "Matching records require attorney review.");return}
 case "conflict":form("Record conflict decision",field("Decision","outcome","text","hold",true,[["hold","Hold for review"],["clear","Clear after review"],["decline","Decline"]])+field("Attorney rationale","rationale","textarea",""),"Record decision",async b=>{await mutate("conflict.record",{inquiry:id,...b},"Conflict decision recorded.")},"Record your decision and the reasons for it.");return;
 case "engage":form("Engagement decision",field("Outcome","outcome","text","hold",true,[["hold","Hold"],["approved","Approve engagement"],["declined","Decline"]])+field("Recorded rationale","rationale","textarea",""),"Save engagement decision",async b=>{await mutate("engagement.record",{inquiry:id,...b},"Engagement decision recorded.")});return;
 case "convert":form("Open a matter",field("Matter title","title","text","Sample consultation matter"),"Create matter",async b=>{const r=await officeAction("matter.convert",{inquiry:id,title:b.title});await refresh();go("matter",r.matter);flash("Matter created from reviewed intake.")},"Conflict clearance and engagement approval are required.");return;
 case "update-work":{const w=(model.work||[]).find(x=>x.id===id);if(!w)throw Error("Work item unavailable.");if(w.status==="unconfirmed"){form("Confirm this deadline",'<p class="notice">'+esc(w.label+" · "+dateLabel(w.due)+" · Source: "+w.source)+'</p><label class="check"><input name="confirmed" type="checkbox" required> I have reviewed the source and due date.</label>',"Confirm",async()=>mutate("work.update",{matter:w.matter,id:w.id,expected:w.status},"Deadline confirmed."));return}await mutate("work.update",{matter:w.matter,id:w.id,expected:w.status},"Work status updated.");return}
 case "revoke":{const g=(model.grants||[]).find(x=>x.id===id);if(!g)throw Error("Release unavailable.");form("Revoke client release",'<p class="notice">This removes the update from the selected client view.</p><label class="check"><input type="checkbox" required> Revoke this release.</label>',"Revoke update",async()=>mutate("release.revoke",{matter:g.matter,id:g.id},"Release revoked."));return}
 case "export":{const x=await demoCall("export"),u=URL.createObjectURL(new Blob([JSON.stringify(x,null,2)],{type:"application/json"}));const el=document.createElement("a");el.href=u;el.download="calibugan-workspace-export.json";el.click();setTimeout(()=>URL.revokeObjectURL(u),1000);flash("Records exported.");return}
 case "reset":form("Reset workspace",'<label class="check"><input type="checkbox" required> Clear the local records and start over.</label>',"Reset workspace",async()=>{await demoCall("reset");disposeStaged();context=null;model={};deskSelection="";deskFilter="all";agendaDay="";await ready("lawyer");go("today");flash("Workspace reset.")});return;
 }
}
document.addEventListener("click",async e=>{const el=e.target.closest("[data-act]");if(!el)return;e.preventDefault();if(busy)return;busy=true;try{await dispatch(el.dataset.act,el.dataset.id||"")}catch(err){flash(err.message||"Unable to complete the action.",true);if(err.status===401){disposeStaged();context=null;model={};go("site")}}finally{busy=false}});
async function restore(){routeFromHash();if(route==="site"){render();return}if(!context)render();try{await ready(route==="client"?"client":"lawyer");render()}catch(e){go("site");flash(e.message||"Could not open the workspace.",true)}}
document.addEventListener("input",e=>{if(e.target.id==="matter-filter"){matterFilter=e.target.value;const r=$("matter-results"),c=$("matter-count");if(r)r.innerHTML=matterListBody();if(c)c.textContent=filteredMatters().length+" of "+matters().length+" working files"}});
document.addEventListener("change",e=>{if(e.target.id==="mobile-document"&&route==="matter"&&authorizedFiles(selected).some(f=>f.id===e.target.value)){documentId=e.target.value;docZoom=100;render();$("mobile-document")?.focus()}});
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"&&context?.role==="lawyer"&&route!=="site"&&route!=="client"){e.preventDefault();searchDialog()}});
window.addEventListener("pagehide",disposeStaged);
window.addEventListener("popstate",restore);
restore();
