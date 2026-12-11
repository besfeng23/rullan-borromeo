const $=id=>document.getElementById(id);
const questions=[
  {topic:"Your Google Sheet",title:"How do you track work in your current Google Sheet?",hint:"Show how you add, update and finish a task. Tell us what we must not change. A screenshot of the sheet with client details removed is especially useful."},
  {topic:"Your usual transactions",title:"Which three government transactions do you handle most often?",hint:"Walk us through one transaction from instructions to completion. You can explain it by voice instead of typing."},
  {topic:"Complications and escalation",title:"What usually causes delays or repeated checking?",hint:"Think about rejected applications, unexpected requirements or follow-ups. When do you need the lawyer to step in?"},
  {topic:"Documents and proof",title:"Where do you keep documents and evidence that work was done?",hint:"For example: Drive folders, receipts, filing acknowledgments or shared links. How are these tied to the Sheet?"},
  {topic:"Progress reporting",title:"How do you update the lawyer and clients on progress?",hint:"What do you report after a government-office visit or completed paperwork? What needs the lawyer's approval before a client sees it?"}
];
const token=decodeURIComponent(location.hash.slice(1));
const validToken=/^[A-Za-z0-9_-]{43}$/.test(token);
let step=0,answers={},name="",files=[],submitted=false,busy=false;
let recorder=null,recordingStream=null,recordingChunks=[],recordingTimer=null,saveTimer=null,saveQueue=Promise.resolve();
let recordingStep=0;

function error(message){$("error").textContent=message;$("error").hidden=!message;}
function status(message){$("save-status").textContent=message;}
function locked(value){busy=value;for(const id of ["back","save","next","attachment","record"]){$(id).disabled=value;} }
function capture(){answers[String(step+1)]=$("answer").value;name=$("respondent").value.trim();}
async function api(op,payload={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch("/api/discovery",{method:"POST",credentials:"same-origin",cache:"no-store",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({op,token,payload}),signal:controller.signal});
    const body=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(body.error||"Your request could not be confirmed.");
    return body.result;
  }catch(e){if(e.name==="AbortError")throw new Error("The connection timed out. Check the saved answers before trying again.");throw e;}
  finally{clearTimeout(timer);}
}
function pendingSave(){
  capture();
  const data={name,answers:{...answers}};
  status("Saving…");
  const current=saveQueue.catch(()=>{}).then(()=>api("save",data));
  saveQueue=current;
  return current.then(()=>{if(saveQueue===current)status("Saved securely");return true;});
}
function queueAutoSave(){
  clearTimeout(saveTimer);
  saveTimer=setTimeout(async()=>{if(busy||submitted)return;try{await pendingSave();}catch(e){status("Not saved");error(e.message);}},1250);
}
function listFiles(){
  const list=$("files");list.replaceChildren();
  for(const file of files.filter(f=>f.question===step+1)){
    const li=document.createElement("li"),left=document.createElement("span"),remove=document.createElement("button");
    left.className="file-name";
    const nameNode=document.createElement("span");nameNode.textContent=file.name;
    const meta=document.createElement("small");
    meta.textContent=(file.state==="uploading"?"Incomplete upload · remove or upload again":"Attached securely")+" · "+(file.size/1024/1024).toFixed(1)+" MB";
    left.append(nameNode,meta);remove.type="button";remove.className="file-remove";remove.textContent="Remove";
    remove.addEventListener("click",async()=>{
      if(busy||submitted)return;
      locked(true);error("");status("Removing…");
      try{await api("file.remove",{id:file.id});files=files.filter(x=>x.id!==file.id);status("Removed");listFiles();}
      catch(e){error(e.message);status("Could not remove");}finally{locked(false);}
    });
    li.append(left,remove);list.append(li);
  }
}
function render(){
  const q=questions[step];$("step-label").textContent="Question "+(step+1)+" of 5";
  $("progress-fill").style.width=((step+1)*20)+"%";
  $("topic").textContent=q.topic;$("question-title").textContent=q.title;$("question-hint").textContent=q.hint;
  $("answer").value=answers[String(step+1)]||"";$("respondent").value=name;
  $("back").disabled=step===0||busy;$("next").textContent=step===4?"Submit answers":"Next question";
  status("Draft saved as you go");error("");listFiles();
}
async function move(delta){
  if(busy||submitted||recorder)return;
  clearTimeout(saveTimer);locked(true);error("");
  try{
    await pendingSave();
    if(delta===1&&step===4){
      if(!confirm("Submit your answers and attachments to the Calibugan review team? You won't be able to edit them afterward."))return;
      if(files.some(f=>f.state==="uploading"))throw new Error("Remove unfinished uploads before submitting.");
      status("Submitting…");
      const result=await api("submit",{name,answers});
      if(!result.submitted)throw new Error("Submission was not confirmed.");
      submitted=true;$("form").hidden=true;$("complete").hidden=false;return;
    }
    step=Math.max(0,Math.min(4,step+delta));render();$("question-title").scrollIntoView({block:"start",behavior:"smooth"});
  }catch(e){error(e.message);status("Check before continuing");}
  finally{locked(false);$("back").disabled=step===0||busy;}
}
function toBase64(bytes){
  let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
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
  if(!raw)return "Attachment"+(suffix||".bin");
  return raw;
}
async function uploadFile(file,question){
  const mime=normalizeMime(file),limit=mime.startsWith("image/")?5*1024*1024:10*1024*1024;
  if(!allowed.has(mime))throw new Error("Choose PNG, JPEG, WebP, or a supported audio file (WebM, M4A, MP3, OGG or WAV).");
  if(file.size<1||file.size>limit)throw new Error("Maximum size: "+(limit/1048576)+" MB per "+(mime.startsWith("image/")?"image":"recording")+".");
  const bytes=await file.arrayBuffer(),digest=await crypto.subtle.digest("SHA-256",bytes);
  const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  const id=crypto.randomUUID(),filename=uploadName(file.name,mime);
  await api("file.begin",{id,question,name:filename,mime,size:file.size,sha256:hex});
  const chunkSize=524288,total=Math.ceil(file.size/chunkSize);
  for(let index=0;index<total;index++){
    const part=new Uint8Array(bytes,index*chunkSize,Math.min(chunkSize,file.size-index*chunkSize));
    status("Uploading "+filename+" · "+Math.round(index/total*100)+"%");
    await api("file.part",{id,index,base64:toBase64(part)});
  }
  await api("file.complete",{id});
  files.push({id,question,name:filename,mime,size:file.size,state:"ready"});
  status("Attachment saved");listFiles();
}
async function selectedFiles(input){
  if(busy||submitted||recorder)return;
  const selected=[...input.files];input.value="";
  if(!selected.length)return;
  clearTimeout(saveTimer);capture();locked(true);error("");
  try{
    await pendingSave();
    for(const file of selected)await uploadFile(file,step+1);
    await refreshFiles();
  }catch(e){error(e.message);status("Upload needs attention");await refreshFiles().catch(()=>{});}
  finally{locked(false);$("back").disabled=step===0;}
}
async function refreshFiles(){
  const current=await api("open");
  files=Array.isArray(current.files)?current.files:[];listFiles();
}
function endRecording(){
  if(recordingTimer)clearTimeout(recordingTimer);recordingTimer=null;
  if(recordingStream){for(const track of recordingStream.getTracks())track.stop();recordingStream=null;}
  $("record").classList.remove("recording");$("record").textContent="Record another voice note";
  $("recording-status").hidden=true;
}
async function toggleRecording(){
  if(busy||submitted)return;
  if(recorder&&recorder.state==="recording"){recorder.stop();return;}
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){error("Voice recording is not supported by this browser. Please attach an audio file instead.");return;}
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
      if(!blob.size){error("No audio was captured. Try again or attach an audio file.");return;}
      locked(true);error("");
      try{capture();await pendingSave();await uploadFile(new File([blob],"Voice note Q"+recordingStep+"."+extension,{type:mime}),recordingStep);await refreshFiles();}
      catch(e){error(e.message);status("Recording upload needs attention");await refreshFiles().catch(()=>{});}
      finally{locked(false);$("back").disabled=step===0;}
    };
    recorder.onerror=()=>{error("Recording failed. Please attach an audio file instead.");recorder=null;endRecording();};
    recorder.start();$("record").classList.add("recording");$("record").textContent="■ Stop recording";
    $("recording-status").textContent="Recording · up to 2 minutes. Tap Stop to save your voice note.";
    $("recording-status").hidden=false;
    recordingTimer=setTimeout(()=>{if(recorder?.state==="recording")recorder.stop();},120000);
  }catch(e){endRecording();error("Microphone unavailable. Allow microphone access or attach an audio file instead.");}
}
$("answer").addEventListener("input",queueAutoSave);
$("respondent").addEventListener("input",queueAutoSave);
$("answer").addEventListener("blur",queueAutoSave);
$("back").addEventListener("click",()=>move(-1));
$("next").addEventListener("click",()=>move(1));
$("save").addEventListener("click",async()=>{
  if(busy||submitted||recorder)return;clearTimeout(saveTimer);locked(true);error("");
  try{await pendingSave();}catch(e){status("Not saved");error(e.message);}
  finally{locked(false);$("back").disabled=step===0;}
});
$("attachment").addEventListener("change",e=>selectedFiles(e.target));
$("record").addEventListener("click",toggleRecording);

async function initialize(){
  $("loading").hidden=true;
  if(!validToken){$("unavailable").hidden=false;return;}
  $("loading").hidden=false;
  try{
    const result=await api("open");
    name=result.name||"";answers=result.answers||{};
    files=result.files||[];submitted=Boolean(result.submitted);
    if(!submitted){
      const firstIncomplete=questions.findIndex((_,i)=>{
        const q=i+1;
        return !String(answers[String(q)]||"").trim() &&
          !files.some(f=>f.question===q&&f.state==="ready");
      });
      step=firstIncomplete<0?4:firstIncomplete;
    }
    $("loading").hidden=true;
    if(submitted){$("complete").hidden=false;return;}
    $("form").hidden=false;render();
  }catch(e){$("loading").hidden=true;$("unavailable").hidden=false;$("unavailable-text").textContent=e.message;}
}
initialize();
