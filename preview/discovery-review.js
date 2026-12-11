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
function render(){
  const target=$("records");target.replaceChildren();
  if(!records.length){target.append(el("p","no-records","No invitations yet. Create a private link above to get started."));return;}
  for(const item of records)target.append(makeRecord(item));
}
async function refresh(){
  const list=await admin("list");if(!Array.isArray(list))throw new Error("Unexpected discovery response.");
  records=list;render();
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
