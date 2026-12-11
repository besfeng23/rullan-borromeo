// Every part travels through the authenticated application. No reusable file URL
// or provider token is exposed to the browser.
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const DOCUMENT_CHUNK_BYTES = 1024 * 1024;
const mimeTypes = {pdf:"application/pdf",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg"};
const hashPattern = /^[a-f0-9]{64}$/;
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)), x=>x.toString(16).padStart(2,"0")).join("");
const cancelled = () => Object.assign(new Error("Transfer cancelled."),{cancelled:true});
const availabilityCopy = {
  legacy: {label:"Private original",message:""},
  available: {label:"Available",message:""},
  clean_verified: {label:"Security check passed",message:""},
  quarantined: {label:"Security check pending",message:"Download and sharing are unavailable until the check passes. Refresh your records to check again."},
  scanning: {label:"Security check in progress",message:"Download and sharing are unavailable until the check passes. Refresh your records to check again."},
  infected: {label:"Security check blocked",message:"This document did not pass the security check. Download and sharing are unavailable. Ask the office to review the file."},
  integrity_blocked: {label:"Document check failed",message:"The saved original could not be verified. Download and sharing are unavailable. Ask the office to review the file."},
  error: {label:"Security check needs attention",message:"The security check could not finish. Download and sharing are unavailable. Refresh your records or ask the office to review the file."},
  scan_expired: {label:"Security recheck needed",message:"A new security check is required. Download and sharing are unavailable. Refresh your records to check again."},
};
const unavailableCopy = {label:"Document unavailable",message:"Availability could not be confirmed. Refresh your records before trying again."};

// Availability is a presentation hint, never authorization. Every protected
// request is still checked by the server. Missing fields support the unchanged
// legacy transport; an explicit unknown status or denied capability fails closed.
export function documentAvailability(document){
  const value=document&&typeof document==="object"?document:{};
  const state=!Object.hasOwn(value,"availability")?"legacy":typeof value.availability==="string"&&value.availability!=="legacy"&&Object.hasOwn(availabilityCopy,value.availability)?value.availability:"unknown";
  const allowed=["legacy","available","clean_verified"].includes(state);
  const canDownload=allowed&&(!Object.hasOwn(value,"can_download")||value.can_download===true);
  const canShare=allowed&&(!Object.hasOwn(value,"can_share")||value.can_share===true);
  const copy=Object.hasOwn(availabilityCopy,state)?availabilityCopy[state]:unavailableCopy;
  const limited=allowed&&(!canDownload||!canShare)?{label:"Access unavailable",message:(!canDownload&&!canShare?"Download and sharing are unavailable.":!canDownload?"Download is unavailable.":"Sharing is unavailable.")+" Refresh your records before trying again."}:null;
  return {state,canDownload,canShare,...(limited||copy)};
}
export function assertDocumentAvailable(document,purpose="download"){
  const status=documentAvailability(document);
  if(status.canDownload)return;
  const message=status.label+". "+status.message;
  throw Object.assign(new Error(purpose==="recovery"?"A complete recovery copy is unavailable. "+message+" No partial copy was created.":message),{code:"document_unavailable"});
}
export function documentUploadMessage(result){
  const status=documentAvailability(result);
  if(status.state==="legacy"&&status.canDownload&&status.canShare)return "Document saved and verified.";
  return "Document saved. "+status.label+"."+(status.message?" "+status.message:"");
}
function completedUploadProgress(result,total,onProgress){
  const status=documentAvailability(result);
  onProgress({phase:status.state==="legacy"&&status.canDownload&&status.canShare?"Document saved":"Document saved; "+status.label.toLowerCase(),done:total,total});
}
function encode(bytes){
  let text="";
  for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(text);
}
function decode(base64,limit=DOCUMENT_CHUNK_BYTES){
  if(typeof base64!=="string"||!base64.length||base64.length>Math.ceil(limit/3)*4||base64.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw Error("The document transfer was incomplete. Try downloading again.");
  const text=atob(base64),bytes=new Uint8Array(text.length);
  for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);
  if(bytes.length>limit||encode(bytes)!==base64)throw Error("The document transfer was incomplete. Try downloading again.");
  return bytes;
}

export async function uploadDocument({file,id,caseId,scope,request,onProgress=()=>{},shouldCancel=()=>false}){
  if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_DOCUMENT_BYTES||typeof file.arrayBuffer!=="function")throw Error("Choose a PDF, PNG or JPEG file up to 25 MiB.");
  const mime=mimeTypes[String(file.name||"").toLowerCase().split(".").pop()];
  if(!mime)throw Error("Choose a PDF, PNG or JPEG document.");
  onProgress({phase:"Checking document",done:0,total:file.size});
  const bytes=new Uint8Array(await file.arrayBuffer()),sha256=await hash(bytes);
  if(shouldCancel())throw cancelled();
  const {result:started}=await request("office.upload.begin",{scope,id,caseId,name:file.name,mime,size:file.size,sha256});
  if(started?.id!==id||!["uploading","complete"].includes(started.state))throw Error("The document upload could not be started. Please retry.");
  if(started.state==="complete"){completedUploadProgress(started,file.size,onProgress);return started;}
  if(started.chunkSize!==DOCUMENT_CHUNK_BYTES||started.size!==file.size||!Array.isArray(started.received))throw Error("The upload response was incomplete. Please retry.");
  const count=Math.ceil(bytes.length/DOCUMENT_CHUNK_BYTES),received=new Set(started.received);
  if([...received].some(i=>!Number.isInteger(i)||i<0||i>=count))throw Error("The upload response was incomplete. Please retry.");
  let done=[...received].reduce((n,i)=>n+Math.min(DOCUMENT_CHUNK_BYTES,bytes.length-i*DOCUMENT_CHUNK_BYTES),0);
  try{
    for(let index=0;index<count;index++){
      if(shouldCancel())throw cancelled();
      if(received.has(index))continue;
      const chunk=bytes.subarray(index*DOCUMENT_CHUNK_BYTES,(index+1)*DOCUMENT_CHUNK_BYTES);
      onProgress({phase:"Uploading document",done,total:bytes.length});
      const {result}=await request("office.upload.part",{scope,id,index,base64:encode(chunk)});
      if(result?.id!==id||result.index!==index||result.received!==true)throw Error("The upload could not be confirmed. Retry to continue from the saved parts.");
      done+=chunk.length;onProgress({phase:"Uploading document",done,total:bytes.length});
    }
    if(shouldCancel())throw cancelled();
    onProgress({phase:"Verifying saved document",done:bytes.length,total:bytes.length});
    const {result}=await request("office.upload.complete",{scope,id});
    if(result?.id!==id||result.state!=="complete")throw Error("The saved document could not be confirmed. Retry before adding another copy.");
    completedUploadProgress(result,bytes.length,onProgress);
    return result;
  }catch(error){
    if(error.cancelled){
      try{await request("office.upload.cancel",{scope,id});}
      catch{throw Error("The transfer stopped, but cleanup could not be confirmed. Its unfinished reservation expires automatically.");}
    }
    throw error;
  }
}

export async function downloadDocument({descriptor,op,scope,id,request,onProgress=()=>{},shouldCancel=()=>false}){
  if(!descriptor)throw Error("The document is unavailable.");
  assertDocumentAvailable(descriptor);
  const name=String(descriptor.name||"approved-document.txt").replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g,"_");
  if(descriptor.mime==="text/plain"&&typeof descriptor.text==="string")return {name,blob:new Blob([descriptor.text],{type:"text/plain;charset=utf-8"})};
  if(!Object.values(mimeTypes).includes(descriptor.mime))throw Error("The document format is unavailable.");
  if(descriptor.transfer!=="chunks"){
    // Original, pre-upgrade files retain their exact persisted representation.
    const bytes=decode(descriptor.base64,2*1024*1024);
    return {name,blob:new Blob([bytes],{type:descriptor.mime})};
  }
  const {size,sha256,chunkSize,parts}=descriptor;
  if(!["document.part","office.file.part"].includes(op)||!Number.isSafeInteger(size)||size<1||size>MAX_DOCUMENT_BYTES||chunkSize!==DOCUMENT_CHUNK_BYTES||parts!==Math.ceil(size/chunkSize)||!hashPattern.test(sha256))throw Error("The document response is incomplete.");
  const bytes=new Uint8Array(size);let done=0;
  for(let index=0;index<parts;index++){
    if(shouldCancel())throw cancelled();
    onProgress({phase:"Downloading document",done,total:size});
    const {result}=await request(op,{scope,id,index});
    if(result?.index!==index||!hashPattern.test(result.sha256))throw Error("The document transfer is incomplete.");
    const chunk=decode(result.base64),expected=Math.min(chunkSize,size-index*chunkSize);
    if(chunk.length!==expected||result.bytes!==expected||await hash(chunk)!==result.sha256)throw Error("The document integrity check failed. Please download it again.");
    bytes.set(chunk,index*chunkSize);done+=chunk.length;
  }
  if(shouldCancel())throw cancelled();
  onProgress({phase:"Checking downloaded document",done,total:size});
  if(await hash(bytes)!==sha256)throw Error("The document integrity check failed. Please download it again.");
  onProgress({phase:"Download ready",done,total:size});
  return {name,blob:new Blob([bytes],{type:descriptor.mime}),sha256};
}
