// Team work has its own narrow projection. A task must never fetch the owner's
// matter detail for its delegate or rely on a client-side role for enforcement.
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;",
})[c]);
const dates = new Intl.DateTimeFormat("en-PH",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Manila"});
const states = {assigned:"Assigned",acknowledged:"In progress",reported:"Awaiting confirmation",closed:"Confirmed"};
const hidden=(key,value)=>'<input type="hidden" name="'+key+'" value="'+escape(value)+'">';
const submit=(text,primary=false)=>'<button type="submit" class="'+(primary?"primary":"secondary")+'">'+escape(text)+'</button>';
const form=(op,body)=>'<form autocomplete="off" data-team-action="'+op+'">'+body+'</form>';
const fold=(label,body)=>'<details><summary>'+escape(label)+'</summary>'+body+'</details>';
const message=(label,name,max)=>'<label>'+label+'<textarea name="'+name+'" rows="3" maxlength="'+max+'" required></textarea></label>';
const delegatePicker=data=>'<label>Responsible person<select name="assigneeId" required><option value="">Select a person</option><option value="'+escape(data.ownerId)+'">Myself</option>'+
 data.members.filter(m=>m.available).map(m=>'<option value="'+escape(m.id)+'">'+escape(m.name)+' · '+escape(m.role)+'</option>').join("")+'</select></label>';
function teamControls(data){
 const grant=fold("Add a team member",form("grant",
  '<p>Use an approved colleague’s exact account email. They will see only their assigned instructions and the file reference.</p>'+
  '<label>Account email<input type="email" name="email" maxlength="254" required></label>'+
  '<label>Responsibility<select name="role" required><option value="">Choose a role</option><option value="associate">Associate</option><option value="staff">Staff</option></select></label>'+
  '<label class="mt-consent"><input type="checkbox" name="confirmed" required> <span>I verified the colleague and this matter.</span></label>'+
  submit("Grant task access",true)));
 const assign=fold("Assign a task",form("assign",delegatePicker(data)+
  '<label>Instructions<input name="label" maxlength="500" required placeholder="Describe the next action"></label>'+
  '<p>The selected person will see the full instruction. Keep private case notes out of this field.</p>'+
  '<label>Due date, if agreed<input type="date" name="due" max="9999-12-31"></label>'+submit("Assign task",true)));
 const roster=data.members.map(m=>'<div class="mt-member"><div><strong>'+escape(m.name)+'</strong><p>'+escape(m.role==="associate"?"Associate":"Staff")+
  (m.available?'':' · Access unavailable')+'</p></div>'+fold("Remove access",form("revoke",hidden("grantId",m.grantId)+
  '<label class="mt-consent"><input type="checkbox" name="confirmed" required> <span>Stop access for '+escape(m.name)+' on this matter. Open work will need reassignment.</span></label>'+submit("Confirm removal")))+'</div>').join("");
 return (data.active?'<div class="mt-tools">'+assign+grant+'</div>':'<p>Only active matters accept assignments.</p>')+
  (roster?'<div class="mt-roster">'+roster+'</div>':'');
}
function taskItem(t,data,detail){
 const fields=hidden("caseId",t.caseId)+hidden("taskId",t.id)+hidden("version",t.version);
 const actions=[];
 if(t.mine&&t.available&&["assigned","acknowledged"].includes(t.state)){
  if(t.state==="assigned")actions.push(form("acknowledge",fields+submit("Acknowledge")));
  actions.push(fold("Report completion",form("report",fields+message("What was completed?","report",1500)+submit("Submit for confirmation",true))));
 }
 if(t.owner&&(detail?data.active:t.active!==false)){
  if(t.state==="reported")actions.push(form("close",fields+submit("Confirm completion",true)));
  if(["closed","reported"].includes(t.state))actions.push(fold("Return for follow-up",form("reopen",fields+message("What still needs attention?","feedback",1000)+submit("Return task"))));
  if(detail&&t.state!=="closed")actions.push(fold("Reassign",form("reassign",fields+delegatePicker(data)+
   '<p>The new assignee receives the original instruction. Prior reports remain in the history.</p>'+submit("Confirm reassignment"))));
 }
 const ref=t.owner&&!detail?'<a href="#matter/'+encodeURIComponent(t.caseId)+'">'+escape(t.reference)+'</a>':escape(t.reference);
 const due=t.due?'<time datetime="'+escape(t.due)+'">'+escape(dates.format(new Date(t.due+"T00:00:00Z")))+'</time>':"No due date";
 return '<article class="mt-task"><header><p>'+ref+' &nbsp;·&nbsp; '+due+'</p><span data-status="'+escape(t.state)+'">'+escape(states[t.state]||"Check status")+'</span></header>'+
  '<h3>'+escape(t.label)+'</h3><p>'+(t.mine?(t.owner?"Assigned to you":"From "+escape(t.ownerName)):"Assigned to "+escape(t.assigneeName))+'</p>'+
  (!t.available&&t.state!=="closed"?'<p class="mt-warning">Task access is unavailable. Check the matter and the assignee before relying on this work.</p>':'')+
  (t.feedback?'<p class="mt-note"><strong>Follow-up</strong> '+escape(t.feedback)+'</p>':'')+
  (t.report?'<p class="mt-note"><strong>Completion report</strong> '+escape(t.report)+'</p>':'')+
  (actions.length?'<div class="mt-actions">'+actions.join("")+'</div>':'')+'</article>';
}
function render(data,detail){
 const first=data.offset+1,last=data.offset+data.tasks.length;
 const closed=data.tasks.filter(t=>t.state==="closed");
 const pending=data.tasks.filter(t=>t.state!=="closed");
 const total=data.total;
 const pager=total>100||data.offset?'<div class="mt-pager">'+
  (data.offset?'<button class="secondary" data-page="'+Math.max(0,data.offset-100)+'" type="button">Previous</button>':"")+
  '<span>'+(!data.tasks.length?"No tasks on this page":first+'–'+last+' of '+total)+'</span>'+
  (last<total?'<button class="secondary" data-page="'+last+'" type="button">Next</button>':"")+'</div>':"";
 return '<header class="mt-heading"><h2>'+(detail?"Matter team":"Assignments")+'</h2><button class="text-button" data-page="0" type="button">Refresh tasks</button></header>'+
  '<p>'+(detail?"Only the matter owner confirms completion. Access is limited to each assignment.":"Open work you own or have been asked to complete. A report stays open until the owner confirms it.")+'</p>'+
  (detail?teamControls(data):"")+
  (pending.length?pending.map(t=>taskItem(t,data,detail)).join(""):!total?'<p class="mt-empty">'+(detail?"No assignments for this matter yet.":"No open assignments.")+'</p>':'')+
  (closed.length?fold("Confirmed work ("+closed.length+")",closed.map(t=>taskItem(t,data,detail)).join("")):"")+pager;
}
const bindings=new WeakMap();
export async function mountTeam(root,{call,caseId,refresh}){
 const details=Boolean(caseId),section=document.createElement("section");
 section.className="matter-team";
 section.setAttribute("aria-label",details?"Matter team":"Assignments");
 const status=document.createElement("p"),body=document.createElement("div");
 status.setAttribute("role","status");status.setAttribute("aria-live","polite");
 status.tabIndex=-1;
 section.append(status,body);
 root.replaceChildren(section);
 bindings.set(root,section);
 const current=()=>section.isConnected&&bindings.get(root)===section;
 let busy=false,data=null;
 const tickets=new WeakMap();
 const note=(text,error=false)=>{
  status.textContent=text;
  status.classList.toggle("mt-warning",error);
 };
 const block=(pending)=>{
  busy=pending;
  section.setAttribute("aria-busy",String(pending));
  for(const control of body.querySelectorAll("button,select,textarea,input"))control.disabled=pending;
 };
 async function load(offset=0,saved=false){
  block(true);
  note("Checking assignments…");
  try{
   const rows=await call(details?"detail":"list",{...(details?{caseId}:{}),offset});
   if(!current())return;
   if(!rows||!Array.isArray(rows.tasks)||!Array.isArray(rows.members)||!Number.isSafeInteger(rows.total)||!Number.isSafeInteger(rows.offset))
    throw Error("Incomplete assignment response");
   data=rows;
   body.innerHTML=render(rows,details);
   note(saved?"Saved. Assignments refreshed.":"");
  }catch{
   if(!current())return;
   data=null; body.innerHTML='<button class="secondary" type="button" data-page="0">Retry loading tasks</button>';
   note((saved?"Saved. ":"")+"Assignments could not be checked. Work may still be pending.",true);
  }finally{if(current())block(false);}
 }
 body.addEventListener("click",event=>{
  const page=event.target.closest("button[data-page]");
  if(page&&!busy&&current())void load(Number(page.dataset.page));
 });
 body.addEventListener("submit",async event=>{
  const form=event.target,op=form.dataset.teamAction;
  if(!op)return;
  event.preventDefault();event.stopPropagation();
  if(!current()||busy||!data)return;
  const fields=Object.fromEntries(new FormData(form));
  if(caseId)fields.caseId=caseId;
  if(fields.version)fields.version=Number(fields.version);
  if(fields.email)fields.email=fields.email.trim();
  if(fields.confirmed)fields.confirmed=true;
  if(fields.assigneeId)fields.grantId=data.members.find(m=>m.id===fields.assigneeId)?.grantId??null;
  const key=JSON.stringify(fields);
  let ticket=tickets.get(form);
  if(!ticket||ticket.key!==key){
   ticket={key,requestId:crypto.randomUUID()};
   tickets.set(form,ticket);
  }
  fields.requestId=ticket.requestId;
  block(true);note("Saving assignment…");
  try{
   const result=await call(op,fields);
   if(!current())return;
   if(!result||!(result.taskId||result.grantId))throw Error("Missing confirmation");
   const offset=data.offset;
   await load(offset,true);
   if(!current())return;
   status.focus({preventScroll:true});
   if(["grant","revoke"].includes(op)&&typeof refresh==="function"){
    // The server already acknowledged the mutation. A failed refresh elsewhere
    // must never invite a duplicate grant or withdrawal.
    try{await refresh();}catch{if(current())note("Access saved. Refresh the matter to check the latest team.",true);}
   }
  }catch(error){
   if(!current())return;
   block(false);
   if([401,403].includes(error?.status)){
    body.innerHTML='<button class="secondary" type="button" data-page="0">Refresh tasks</button>';
    note("Access could not be confirmed. Check this account and its permission for the matter.",true);
   }else if(error?.status===409){
    note("The record changed. Refresh tasks before submitting again.",true);
   }else if(error?.status===400){
    note("Check the assignment details and try again.",true);
   }else{
    note("The save could not be confirmed. Refresh tasks or retry without changing the details.",true);
   }
   status.focus();
  }
 });
 await load();
}
