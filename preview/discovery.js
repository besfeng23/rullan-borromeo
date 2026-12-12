import {createDiscoveryCache} from "./discovery-draft-store.js";

const $=id=>document.getElementById(id);
const questions=[
  {topic:"Your Google Sheet",title:"How do you track work in your current Google Sheet?",hint:"Show how you add, update and finish a task. Tell us what we must not change. A screenshot of the sheet with client details removed is especially useful."},
  {topic:"Your usual transactions",title:"Which three government transactions do you handle most often?",hint:"Walk us through one transaction from instructions to completion. You can explain it by voice instead of typing."},
  {topic:"Complications and escalation",title:"What usually causes delays or repeated checking?",hint:"Think about rejected applications, unexpected requirements or follow-ups. When do you need the lawyer to step in?"},
  {topic:"Documents and proof",title:"Where do you keep documents and evidence that work was done?",hint:"For example: Drive folders, receipts, filing acknowledgments or shared links. How are these tied to the Sheet?"},
  {topic:"Progress reporting",title:"How do you update the lawyer and clients on progress?",hint:"What do you report after a government-office visit or completed paperwork? What needs the lawyer's approval before a client sees it?"}
];
let token="";
try{token=decodeURIComponent(location.hash.slice(1));}catch{}
const validToken=/^[A-Za-z0-9_-]{43}$/.test(token);
const cache=validToken?createDiscoveryCache(token):null;
let step=0,answers={},name="",files=[],submitted=false,busy=false;
let revision=0,serverVerified=false,serverSnapshot=null,dirty=false,conflict=false;
let cacheHealthy=Boolean(cache),localWrite=Promise.resolve(),localSaving=false,editSequence=0,protectedSequence=0;
let saveQueue=Promise.resolve(),saveInProgress=false,saveTimer=null,resumeInProgress=false;
let recorder=null,recordingStream=null,recordingChunks=[],recordingTimer=null,recordingStep=0;
const shallowAnswers=value=>{
  const clean={};
  if(value&&typeof value==="object"&&!Array.isArray(value)){
    for(let i=1;i<=5;i++)if(typeof value[String(i)]==="string")clean[String(i)]=value[String(i)].slice(0,8000);
  }
  return clean;
};
const cloneAnswers=()=>({...answers});
function status(message){$("save-status").textContent=message;}
function error(message){$("error").textContent=message;$("error").hidden=!message;}
function locked(value){
  busy=value;
  for(const id of ["back","save","next","attachment","record"])$(id).disabled=value;
  $("answer").disabled=value;$("respondent").disabled=value;
}
function capture(){answers[String(step+1)]=$("answer").value;name=$("respondent").value.trim();}
async function api(op,payload={},extra={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch("/api/discovery",{
      method:"POST",credentials:"same-origin",cache:"no-store",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({op,token,payload}),signal:controller.signal,...extra
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok){
      const e=new Error(data.error||"Your request could not be confirmed.");
      e.status=response.status;throw e;
    }
    return data.result;
  }catch(e){
    if(e.name==="AbortError")throw Error("The connection timed out. Your draft remains protected on this device.");
    throw e;
  }finally{clearTimeout(timer);}
}
function backupSnapshot(){
  return {name,answers:cloneAnswers(),baseRevision:revision,dirty,editedAt:Date.now()};
}
function protectDraft(){
  if(!cache)return Promise.resolve();
  const data=backupSnapshot(),seq=editSequence;
  localSaving=true;
  const next=localWrite.catch(()=>{}).then(()=>cache.saveDraft(data));
  localWrite=next.then(()=>{
    protectedSequence=Math.max(protectedSequence,seq);
    localSaving=false;
    if(dirty&&!saveInProgress&&!conflict)status("Protected on this device · syncing…");
  }).catch(()=>{
    cacheHealthy=false;localSaving=false;
    status("Device backup unavailable · use Save draft before leaving");
  });
  return localWrite;
}
function scheduleAutoSave(delay=750){
  clearTimeout(saveTimer);
  if(submitted||conflict)return;
  saveTimer=setTimeout(()=>{
    if(busy){scheduleAutoSave(450);return;}
    pendingSave().catch(()=>{});
  },delay);
}
function edited(){
  if(submitted)return;
  capture();dirty=true;editSequence++;
  status(cacheHealthy?"Protecting your changes…":"Save required before leaving");
  protectDraft();scheduleAutoSave();
}
function pendingSave(){
  capture();
  const current=saveQueue.catch(()=>{}).then(async()=>{
    await localWrite.catch(()=>{});
    if(conflict)throw Error("Compare the recovered and server-saved versions before continuing.");
    if(!serverVerified){
      const remote=await api("open");
      await reconcileRemote(remote);
      if(conflict)throw Error("A newer version exists. Compare it before saving.");
    }
    if(!dirty)return true;
    const snapshot={name,answers:cloneAnswers(),expectedRevision:revision};
    const sequence=editSequence;
    saveInProgress=true;status("Saving to the workspace…");
    try{
      const result=await api("save",snapshot);
      if(result?.saved!==true||!Number.isInteger(result.revision))
        throw Error("The server did not confirm a saved revision.");
      revision=result.revision;
      serverSnapshot={name:snapshot.name,answers:snapshot.answers,revision};
      serverVerified=true;
      if(sequence===editSequence){dirty=false;status("Saved to the workspace");}
      else{status("Newer changes protected · syncing…");scheduleAutoSave(150);}
      await protectDraft();
      return true;
    }catch(e){
      status(cacheHealthy?"Protected on device · not yet synced":"Not saved · reconnect and try again");
      if(e.status===409){
        try{const remote=await api("open");await reconcileRemote(remote);}catch(x){if(x.status!==409)error(x.message);}
      }else if(!navigator.onLine){error("You're offline. Your answers are protected on this device; they will sync when connected.");}
      else error(e.message);
      // Keep retrying a protected draft after transient network/server errors.
      // Never retry a conflicting revision without the respondent's decision.
      if(e.status!==409&&dirty&&!submitted&&!conflict)scheduleAutoSave(5000);
      throw e;
    }finally{saveInProgress=false;}
  });
  saveQueue=current;
  return current;
}
function listFiles(){
  const list=$("files");list.replaceChildren();
  for(const file of files.filter(f=>f.question===step+1)){
    const li=document.createElement("li"),left=document.createElement("span"),remove=document.createElement("button");
    left.className="file-name";
    const nameNode=document.createElement("span");nameNode.textContent=file.name;
    const meta=document.createElement("small");
    meta.textContent=(file.state==="ready"?"Saved to the workspace":
      file.state==="device"?"Protected on this device · upload pending":"Upload unfinished · remove or resume")+" · "+(file.size/1048576).toFixed(1)+" MB";
    left.append(nameNode,meta);
    remove.type="button";remove.className="file-remove";remove.textContent="Remove";
    remove.addEventListener("click",async()=>{
      if(busy||submitted)return;
      if(!confirm("Remove this attachment? It will no longer be included in the questionnaire."))return;
      locked(true);error("");status("Removing attachment…");
      try{
        if(file.state!=="device")await api("file.remove",{id:file.id});
        await cache?.removeMedia(file.id);
        files=files.filter(f=>f.id!==file.id);status("Attachment removed");listFiles();
      }catch(e){status("Attachment could not be removed");error(e.message);}
      finally{locked(false);}
    });
    li.append(left,remove);list.append(li);
  }
}
function render(){
  const q=questions[step];
  $("step-label").textContent="Question "+(step+1)+" of 5";
  $("progress-fill").style.width=((step+1)*20)+"%";
  $("topic").textContent=q.topic;$("question-title").textContent=q.title;$("question-hint").textContent=q.hint;
  $("answer").value=answers[String(step+1)]||"";$("respondent").value=name;
  $("back").disabled=step===0||busy;
  $("next").textContent=step===4?"Submit answers":"Next question";
  status(conflict?"Review saved versions":dirty?(cacheHealthy?"Protected on device · syncing…":"Not yet saved to server"):revision>0?"Saved to the workspace":"Ready · answers save automatically");
  listFiles();
}
function compareVersions(){
  const root=$("version-differences");root.replaceChildren();
  if(!serverSnapshot)return;
  const remote=serverSnapshot,local={name,answers};
  const items=[["Name",local.name,remote.name]];
  for(let i=1;i<=5;i++)items.push(["Question "+i,local.answers[String(i)]||"",remote.answers[String(i)]||""]);
  for(const [label,a,b] of items){
    if(a===b)continue;
    const row=document.createElement("p"),title=document.createElement("strong");
    title.textContent=label;row.append(title);
    const ours=document.createElement("span"),theirs=document.createElement("span");
    ours.textContent="On this device: "+(a||"(blank)")+"\n";
    theirs.textContent="Saved on server: "+(b||"(blank)");
    row.append(ours,theirs);root.append(row);
  }
}
function downloadBytes(bytes,mime,filename){
  const url=URL.createObjectURL(new Blob([bytes],{type:mime}));
  const a=document.createElement("a");a.href=url;a.download=filename;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function downloadAnswers(){
  if(!submitted)capture();
  const content=["Rullan-Borromeo Law — personal copy of questionnaire answers","Name: "+(name||"(not supplied)"),""];
  for(let i=0;i<questions.length;i++){
    content.push(String(i+1)+". "+questions[i].title,answers[String(i+1)]||"(no written answer)","");
  }
  content.push("This copy contains typed answers only. Original attachments are stored separately.");
  downloadBytes(content.join("\n"),"text/plain;charset=utf-8","calibugan-my-answers.txt");
}
async function showUnsentMedia(){
  const root=$("unsent-media");root.replaceChildren();
  const pending=await cache?.pendingMedia().catch(()=>[])||[];
  root.hidden=!pending.length;
  for(const file of pending){
    const button=document.createElement("button");button.type="button";
    button.textContent="Download protected "+file.name;
    button.addEventListener("click",async()=>{
      button.disabled=true;
      try{
        const media=await cache.readMedia(file.id);
        if(!media)throw Error("The local recording could not be recovered.");
        downloadBytes(await media.blob.arrayBuffer(),media.mime,media.name);
      }catch(e){error(e.message);}finally{button.disabled=false;}
    });
    root.append(button);
  }
}
async function showSubmitted(unsent=false){
  submitted=true;serverVerified=true;
  $("form").hidden=true;$("unavailable").hidden=true;$("complete").hidden=false;
  $("unsent-warning").hidden=!unsent;
  $("download-unsent").hidden=!unsent;
  $("complete-message").textContent=unsent?
    "The questionnaire was submitted from another tab or device. Your later unsynced work has not been discarded.":
    "Your submitted answers and confirmed attachments are safely recorded for authorized practice review.";
  if(unsent){
    await protectDraft();
    await showUnsentMedia();
  }else{
    // Never clear every tab's encrypted cache on submission. Another tab may
    // have locally protected text or audio that has not reached the server.
    // The respondent can explicitly clear device data later, but successful
    // submission must not erase unrelated unconfirmed work.
    dirty=false;
  }
}
function showConflict(){
  conflict=true;$("recovery").hidden=false;
  $("recovery-details").textContent="Another tab or device saved a different answer. Nothing has been discarded. Choose carefully which version should become the current one.";
  compareVersions();status("Two versions exist · no automatic overwrite");
  error("Your unsynced answers are still protected on this device.");
}
function hideConflict(){$("recovery").hidden=true;conflict=false;error("");}
async function reconcileRemote(remote){
  if(remote.submitted){
    const differs=dirty&&(name!==(remote.name||"")||
      Object.entries(shallowAnswers(answers)).some(([k,v])=>shallowAnswers(remote.answers)[k]!==v));
    const pendingFiles=await cache?.pendingMedia().catch(()=>[])||[];
    await showSubmitted(differs||pendingFiles.length>0);
    return;
  }
  const newest={name:remote.name||"",answers:shallowAnswers(remote.answers),revision:Number(remote.revision)||0};
  const own={name,answers:cloneAnswers()};
  if(dirty){
    if(newest.revision!==revision &&
       (own.name!==newest.name||JSON.stringify(own.answers)!==JSON.stringify(newest.answers))){
      serverSnapshot=newest;showConflict();return;
    }
    revision=newest.revision;serverSnapshot=newest;serverVerified=true;
    if(own.name===newest.name && JSON.stringify(own.answers)===JSON.stringify(newest.answers)){
      dirty=false;await protectDraft();
    }
  }else{
    name=newest.name;answers=newest.answers;revision=newest.revision;serverSnapshot=newest;
    serverVerified=true;
  }
}
async function move(delta){
  if(busy||submitted||recorder)return;
  clearTimeout(saveTimer);capture();locked(true);error("");
  try{
    let pendingOffline=false;
    try{await pendingSave();}
    catch(e){
      // Ordinary navigation must work offline if an encrypted on-device copy
      // has finished saving. Final submission always requires server proof.
      if(conflict||!cacheHealthy||protectedSequence<editSequence||delta===1&&step===4)throw e;
      pendingOffline=true;
    }
    if(conflict)throw Error("Review your saved versions before continuing.");
    if(delta===1&&step===4){
      if(!confirm("Submit your answers and attachments? Editing will close, but your answers stay stored for the authorized practice review team."))return;
      const pending=files.filter(f=>f.state!=="ready");
      if(pending.length)throw Error("Finish uploading or remove pending attachments before submitting.");
      status("Submitting securely…");
      const result=await api("submit",{name,answers:cloneAnswers(),expectedRevision:revision});
      if(result?.submitted!==true)throw Error("The server has not confirmed submission.");
      revision=result.revision;
      await showSubmitted(false);
      return;
    }
    step=Math.max(0,Math.min(4,step+delta));render();
    if(pendingOffline)status("Protected on device · will sync when connected");
    $("question-title").scrollIntoView({block:"start",behavior:"smooth"});
  }catch(e){error(e.message);status(cacheHealthy?"Answers protected on device":"Could not confirm save");}
  finally{locked(false);$("back").disabled=step===0||busy;}
}
function toBase64(bytes){
  let binary="";for(let i=0;i<bytes.length;i+=8192)
    binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
function normalizeMime(file){
  const type=(file.type||"").toLowerCase().split(";")[0];
  if(type==="audio/x-m4a"||type==="audio/m4a")return "audio/mp4";
  if(type==="audio/x-wav"||type==="audio/wave")return "audio/wav";
  if(type==="audio/mp3")return "audio/mpeg";
  return type;
}
const allowed=new Set(["image/png","image/jpeg","image/webp","audio/webm","audio/mp4","audio/mpeg","audio/ogg","audio/wav"]);
function uploadName(original,mime){
  const suffix={"audio/mp4":".m4a","audio/webm":".webm","audio/wav":".wav","audio/ogg":".ogg","audio/mpeg":".mp3"}[mime];
  const raw=(original||"").replace(/[/\\\x00-\x1f\x7f]/g,"_").slice(0,150);
  return raw||"Attachment"+(suffix||".bin");
}
async function uploadFile(file,question,{id=crypto.randomUUID(),alreadyProtected=false}={}){
  const mime=normalizeMime(file),limit=mime.startsWith("image/")?5242880:10485760;
  if(!allowed.has(mime))throw Error("Choose PNG/JPEG/WebP or supported voice audio.");
  if(file.size<1||file.size>limit)throw Error("Maximum size "+(limit/1048576)+" MB for "+(mime.startsWith("image/")?"images":"recordings")+".");
  const filename=uploadName(file.name,mime);
  if(!alreadyProtected){
    if(!cacheHealthy||!cache)throw Error("Protected device storage is unavailable. Choose a regular browser before attaching important evidence.");
    status("Protecting attachment on this device…");
    await cache.saveMedia(id,{name:filename,mime,question},file);
  }
  if(!files.some(f=>f.id===id))files.push({id,question,name:filename,mime,size:file.size,state:"device"});
  listFiles();
  const bytes=await file.arrayBuffer(),digest=await crypto.subtle.digest("SHA-256",bytes);
  const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  const begun=await api("file.begin",{id,question,name:filename,mime,size:file.size,sha256:hash});
  if(begun.state!=="ready"){
    const chunkSize=524288,total=Math.ceil(file.size/chunkSize);
    for(let index=0;index<total;index++){
      const part=new Uint8Array(bytes,index*chunkSize,Math.min(chunkSize,file.size-index*chunkSize));
      status("Uploading "+filename+" · "+Math.round((index+1)/total*100)+"%");
      await api("file.part",{id,index,base64:toBase64(part)});
    }
    await api("file.complete",{id});
  }
  await cache?.removeMedia(id);
  const item=files.find(f=>f.id===id);
  if(item)item.state="ready";
  status("Attachment saved to the workspace");listFiles();
}
async function refreshFiles(){
  if(!serverVerified)return;
  const remote=await api("open");
  if(remote.submitted){await reconcileRemote(remote);return;}
  const fromServer=Array.isArray(remote.files)?remote.files:[];
  const pending=await cache?.pendingMedia().catch(()=>[])||[];
  files=[...fromServer];
  for(const local of pending){
    if(!files.some(f=>f.id===local.id))files.push({...local,state:"device"});
    else if(files.find(f=>f.id===local.id).state==="ready")await cache.removeMedia(local.id).catch(()=>{});
  }
  listFiles();
}
async function resumeMedia(){
  if(resumeInProgress||busy||submitted||!serverVerified||!cacheHealthy)return;
  resumeInProgress=true;
  try{
    const pending=await cache.pendingMedia();
    if(!pending.length)return;
    locked(true);
    for(const item of pending){
      try{
        const recovered=await cache.readMedia(item.id);
        if(!recovered)continue;
        const file=new File([recovered.blob],recovered.name,{type:recovered.mime});
        await uploadFile(file,recovered.question,{id:recovered.id,alreadyProtected:true});
      }catch(e){
        status("Recording or screenshot protected on device · upload will retry");
        error(e.message);
        break;
      }
    }
    await refreshFiles().catch(()=>{});
  }finally{locked(false);resumeInProgress=false;}
}
async function selectedFiles(input){
  if(busy||submitted||recorder)return;
  const selected=[...input.files];input.value="";
  if(!selected.length)return;
  clearTimeout(saveTimer);capture();locked(true);error("");
  try{
    try{await pendingSave();}
    catch(e){if(conflict||!cacheHealthy||protectedSequence<editSequence)throw e;}
    for(const file of selected)await uploadFile(file,step+1);
    await refreshFiles();
  }catch(e){
    error(e.message);status("Attachment is protected on device · retry when connected");
    await refreshFiles().catch(()=>{});
  }finally{locked(false);$("back").disabled=step===0;}
}
function endRecording(){
  if(recordingTimer)clearTimeout(recordingTimer);recordingTimer=null;
  if(recordingStream){for(const track of recordingStream.getTracks())track.stop();recordingStream=null;}
  $("record").classList.remove("recording");$("record").textContent="Record another voice note";
  $("recording-status").hidden=true;
}
async function toggleRecording(){
  if(busy||submitted)return;
  if(recorder?.state==="recording"){recorder.stop();return;}
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
    error("Voice recording is unavailable in this browser. Attach an audio recording instead.");return;
  }
  error("");
  try{
    recordingStream=await navigator.mediaDevices.getUserMedia({audio:true});
    const choices=["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus"];
    const selected=choices.find(type=>MediaRecorder.isTypeSupported(type));
    recorder=new MediaRecorder(recordingStream,selected?{mimeType:selected}:{});
    recordingChunks=[];recordingStep=step+1;
    recorder.ondataavailable=e=>{if(e.data?.size)recordingChunks.push(e.data);};
    recorder.onstop=async()=>{
      const mime=normalizeMime({type:recorder.mimeType||recordingChunks[0]?.type||"audio/webm"});
      const extension={"audio/webm":"webm","audio/mp4":"m4a","audio/ogg":"ogg"}[mime]||"webm";
      const blob=new Blob(recordingChunks,{type:mime});
      recorder=null;endRecording();
      if(!blob.size){error("No audio was captured. Please try again.");return;}
      locked(true);error("");
      try{
        capture();await protectDraft();
        // Back up this just-finished recording before any network request,
        // including while entirely offline.
        await uploadFile(new File([blob],"Voice note Q"+recordingStep+"."+extension,{type:mime}),recordingStep);
        await refreshFiles();
      }catch(e){error(e.message);status("Voice note protected on device · upload pending");await refreshFiles().catch(()=>{});}
      finally{locked(false);$("back").disabled=step===0;}
    };
    recorder.onerror=()=>{error("Recording failed. Attach an existing audio file instead.");recorder=null;endRecording();};
    recorder.start();$("record").classList.add("recording");$("record").textContent="■ Stop recording";
    $("recording-status").textContent="Recording · stop to protect your voice note on this device. Leaving during a recording can lose the unfinished audio.";
    $("recording-status").hidden=false;
    recordingTimer=setTimeout(()=>{if(recorder?.state==="recording")recorder.stop();},120000);
  }catch(e){endRecording();error("Microphone unavailable. Allow microphone access or attach audio instead.");}
}
function firstIncompleteStep(){
  const index=questions.findIndex((_,i)=>{
    const q=i+1;return !String(answers[String(q)]||"").trim()&&!files.some(f=>f.question===q&&f.state==="ready");
  });
  return index<0?4:index;
}
async function initialize(){
  $("loading").hidden=true;
  if(!validToken){$("unavailable").hidden=false;return;}
  $("loading").hidden=false;
  let saved=[];
  try{saved=await cache.loadDrafts();}catch{cacheHealthy=false;}
  let remote=null,networkError=null;
  try{remote=await api("open");}catch(e){networkError=e;}
  // A previous closed tab may still have an encrypted "unsynced" snapshot,
  // even though a later tab successfully saved those exact answers. Ignore
  // backups already represented by the server, without discarding their bytes.
  const serverAnswers=shallowAnswers(remote?.answers);
  const local=saved.find(item=>item.dirty&&(!remote||
    item.name!==(remote.name||"")||
    Object.entries(shallowAnswers(item.answers)).some(([key,val])=>serverAnswers[key]!==val)
  ))??(!remote?saved[0]??null:null);
  if(remote?.submitted){
    const savedServer=shallowAnswers(remote.answers);
    const unsent=saved.find(item=>item.dirty&&(
      item.name!==(remote.name||"")||
      Object.entries(shallowAnswers(item.answers)).some(([key,val])=>savedServer[key]!==val)
    ));
    if(unsent){
      name=String(unsent.name||"");answers=shallowAnswers(unsent.answers);
      dirty=true;revision=Number(unsent.baseRevision)||0;
      editSequence=1;protectedSequence=1;
    }
    const pendingFiles=await cache?.pendingMedia().catch(()=>[])||[];
    $("loading").hidden=true;
    await showSubmitted(Boolean(unsent)||pendingFiles.length>0);return;
  }
  if(remote){
    const remoteRevision=Number(remote.revision)||0;
    name=String(remote.name||"");answers=shallowAnswers(remote.answers);
    revision=remoteRevision;serverVerified=true;
    serverSnapshot={name,answers:cloneAnswers(),revision};
    files=Array.isArray(remote.files)?remote.files:[];
  }
  if(local){
    if(!remote || local.baseRevision===revision ||
       (local.name===name&&JSON.stringify(shallowAnswers(local.answers))===JSON.stringify(answers))){
      name=String(local.name||"");answers=shallowAnswers(local.answers);
      dirty=Boolean(local.dirty)||!remote;
      if(remote&&name===remote.name&&JSON.stringify(answers)===JSON.stringify(shallowAnswers(remote.answers)))dirty=false;
      if(!remote)revision=Number(local.baseRevision)||0;
      editSequence=1;protectedSequence=1;
    }else{
      name=String(local.name||"");answers=shallowAnswers(local.answers);
      dirty=true;editSequence=1;protectedSequence=1;
      showConflict();
    }
  }
  if(!remote&&!local){
    $("loading").hidden=true;$("unavailable").hidden=false;
    $("unavailable-text").textContent=networkError?.message||"Check the connection and reopen your private link.";
    return;
  }
  const pending=await cache?.pendingMedia().catch(()=>[])||[];
  for(const media of pending)if(!files.some(f=>f.id===media.id))files.push({...media,state:"device"});
  step=firstIncompleteStep();
  $("loading").hidden=true;$("form").hidden=false;
  render();
  if(conflict)showConflict();
  else if(!remote){
    status(cacheHealthy?"Offline · answers recovered securely on this device":"No confirmed local backup");
    error("The server could not be reached. You can type; your answers will sync when connected.");
  }else if(dirty){
    status("Recovered on this device · syncing to the workspace");
    scheduleAutoSave(150);
  }
  if(remote&&pending.length)setTimeout(()=>resumeMedia(),300);
}
async function reconnect(){
  if(submitted||busy||recorder||conflict)return;
  if(!serverVerified){
    try{
      const remote=await api("open");
      await reconcileRemote(remote);
      if(submitted)return;
      if(!conflict){render();pendingSave().catch(()=>{});}
    }catch(e){status("Offline · protected on this device");}
  }else{
    if(dirty)pendingSave().catch(()=>{});
    await resumeMedia().catch(()=>{});
  }
}
$("answer").addEventListener("input",edited);
$("respondent").addEventListener("input",edited);
$("answer").addEventListener("blur",()=>{if(dirty&&!busy)pendingSave().catch(()=>{});});
$("respondent").addEventListener("blur",()=>{if(dirty&&!busy)pendingSave().catch(()=>{});});
$("back").addEventListener("click",()=>move(-1));
$("next").addEventListener("click",()=>move(1));
$("save").addEventListener("click",async()=>{
  if(busy||submitted||recorder)return;
  clearTimeout(saveTimer);locked(true);error("");
  try{await pendingSave();}catch(e){error(e.message);}
  finally{locked(false);$("back").disabled=step===0;}
});
$("attachment").addEventListener("change",e=>selectedFiles(e.target));
$("record").addEventListener("click",toggleRecording);
$("download-copy").addEventListener("click",downloadAnswers);
$("download-unsent").addEventListener("click",downloadAnswers);
$("retry-open").addEventListener("click",()=>{window.location.reload();});
$("keep-recovered").addEventListener("click",async()=>{
  if(!conflict||!serverSnapshot||busy)return;
  if(!confirm("Use the answers recovered from this device as the latest version? The previous server version will remain in the private revision history."))return;
  revision=serverSnapshot.revision;serverVerified=true;dirty=true;
  hideConflict();editSequence++;await protectDraft();
  try{await pendingSave();render();}catch(e){error(e.message);}
});
$("keep-server").addEventListener("click",async()=>{
  if(!conflict||!serverSnapshot||busy)return;
  if(!confirm("Use the last server-saved answers instead? Your local draft will no longer be used."))return;
  name=serverSnapshot.name;answers=shallowAnswers(serverSnapshot.answers);revision=serverSnapshot.revision;
  dirty=false;serverVerified=true;editSequence++;await protectDraft();
  hideConflict();render();
});
window.addEventListener("online",()=>{reconnect().catch(()=>{});});
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="hidden"&&!submitted){
    if(dirty)protectDraft();
    if(dirty&&!saveInProgress&&!conflict&&serverVerified&&navigator.onLine)pendingSave().catch(()=>{});
  }else if(document.visibilityState==="visible"){
    reconnect().catch(()=>{});
  }
});
window.addEventListener("pagehide",()=>{
  if(!dirty||!serverVerified||conflict||saveInProgress||!navigator.onLine)return;
  capture();
  const body=JSON.stringify({op:"save",token,payload:{name,answers:cloneAnswers(),expectedRevision:revision}});
  if(body.length<60000){
    fetch("/api/discovery",{method:"POST",credentials:"same-origin",cache:"no-store",keepalive:true,
      headers:{"Content-Type":"application/json"},body}).catch(()=>{});
  }
});
window.addEventListener("beforeunload",e=>{
  if(recorder||dirty&&(!cacheHealthy||protectedSequence<editSequence)){
    e.preventDefault();e.returnValue="";
  }
});
initialize();
