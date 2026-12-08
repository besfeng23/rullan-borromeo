import test from "node:test";
import assert from "node:assert/strict";
import { File } from "node:buffer";
import { createHash } from "node:crypto";
import { MAX_DOCUMENT_BYTES, DOCUMENT_CHUNK_BYTES, uploadDocument, downloadDocument } from "../preview/portal-transfer.js";

const id="60000000-0000-4000-8000-000000000001",caseId="60000000-0000-4000-8000-000000000002";
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const payload=size=>{const bytes=Buffer.alloc(size,0x61);bytes.write("%PDF-1.7\nSynthetic transfer fixture\n");return bytes;};
const makeFile=bytes=>new File([bytes],"synthetic-transfer.pdf",{type:"application/pdf"});
const descriptor=bytes=>({name:"synthetic-transfer.pdf",mime:"application/pdf",transfer:"chunks",size:bytes.length,sha256:digest(bytes),chunkSize:DOCUMENT_CHUNK_BYTES,parts:Math.ceil(bytes.length/DOCUMENT_CHUNK_BYTES)});
const part=bytes=>({index:0,base64:bytes.toString("base64"),bytes:bytes.length,sha256:digest(bytes)});

// Simulated API transport for client behavior. Database authorization, byte
// validation and actual 25MiB PDF recovery are exercised in the separate SQL suite.
function uploadTransport({afterPart,afterComplete,cancelFails=false}={}) {
 const calls=[],parts=new Map();let metadata,state="uploading",cancelled=false;
 const request=async(op,body)=>{
  calls.push({op,scope:body.scope,id:body.id,index:body.index,requestBytes:Buffer.byteLength(JSON.stringify({op,...body}))});
  if(op==="office.upload.begin"){
   if(metadata)assert.deepEqual(body,metadata,"Retries must bind the same upload metadata and checksum");else metadata={...body};
   return {result:{id:body.id,state,size:body.size,chunkSize:DOCUMENT_CHUNK_BYTES,received:[...parts.keys()]}};
  }
  if(op==="office.upload.part"){
   const content=Buffer.from(body.base64,"base64");assert.ok(content.length<=DOCUMENT_CHUNK_BYTES);
   if(parts.has(body.index))assert.deepEqual(content,parts.get(body.index));else parts.set(body.index,content);
   await afterPart?.(body.index);
   return {result:{id:body.id,index:body.index,received:true}};
  }
  if(op==="office.upload.complete"){
   const original=Buffer.concat([...parts].sort(([a],[b])=>a-b).map(([,bytes])=>bytes));
   assert.equal(original.length,metadata.size);assert.equal(digest(original),metadata.sha256);
   state="complete";await afterComplete?.();
   return {result:{id:body.id,state}};
  }
  if(op==="office.upload.cancel"){
   if(cancelFails)throw Error("Synthetic cleanup outage");
   cancelled=true;parts.clear();return {result:{id:body.id,state:"cancelled"}};
  }
  throw Error("Unexpected simulated upload operation");
 };
 return {request,calls,parts,get cancelled(){return cancelled;},get state(){return state;}};
}
function downloadTransport(bytes,{edit,beforeRead}={}) {
 const calls=[];
 return {calls,request:async(op,body)=>{
  calls.push({op,...body});await beforeRead?.(body.index);
  const chunk=bytes.subarray(body.index*DOCUMENT_CHUNK_BYTES,(body.index+1)*DOCUMENT_CHUNK_BYTES);
  let result={...part(chunk),index:body.index};if(edit)result=edit(result,body.index);
  return {result};
 }};
}
const upload=(file,request,options={})=>uploadDocument({file,id,caseId,scope:"review",request,...options});
const download=(bytes,request,options={})=>downloadDocument({descriptor:descriptor(bytes),op:"document.part",scope:"review",id,request,...options});

test("25MiB client transfer stays within body limits and verifies the complete downloaded original",async()=>{
 const bytes=payload(MAX_DOCUMENT_BYTES),up=uploadTransport(),progress=[];
 assert.deepEqual(await upload(makeFile(bytes),up.request,{onProgress:value=>progress.push(value)}),{id,state:"complete"});
 assert.equal(up.parts.size,25);
 assert.ok(up.calls.every(call=>call.scope==="review"&&call.id===id&&call.requestBytes<1500000));
 assert.equal(up.calls.filter(call=>call.op==="office.upload.complete").length,1);
 assert.equal(progress.at(-1).phase,"Document saved");assert.equal(progress.at(-1).done,bytes.length);
 const down=downloadTransport(bytes),received=await download(bytes,down.request);
 assert.equal(down.calls.length,25);
 assert.deepEqual(down.calls.map(call=>call.index),Array.from({length:25},(_,i)=>i));
 assert.ok(down.calls.every(call=>call.op==="document.part"&&call.scope==="review"&&call.id===id));
 assert.equal(received.blob.size,bytes.length);assert.equal(received.sha256,digest(bytes));
 assert.equal(digest(Buffer.from(await received.blob.arrayBuffer())),digest(bytes));
});
test("a lost part acknowledgement resumes saved parts without discarding the original reservation",async()=>{
 const bytes=payload(DOCUMENT_CHUNK_BYTES+137);let lose=true;
 const transport=uploadTransport({afterPart:()=>{if(lose){lose=false;throw Error("Synthetic lost acknowledgement");}}});
 await assert.rejects(upload(makeFile(bytes),transport.request),/lost acknowledgement/);
 assert.equal(transport.parts.size,1);assert.equal(transport.cancelled,false);
 await upload(makeFile(bytes),transport.request);
 assert.deepEqual(transport.calls.filter(call=>call.op==="office.upload.part").map(call=>call.index),[0,1]);
 assert.equal(transport.state,"complete");
});
test("a lost completion response is resolved by the same upload ID without another copy",async()=>{
 let lose=true;const bytes=payload(2048),transport=uploadTransport({afterComplete:()=>{if(lose){lose=false;throw Error("Synthetic lost completion");}}});
 await assert.rejects(upload(makeFile(bytes),transport.request),/lost completion/);
 assert.equal(transport.state,"complete");
 await upload(makeFile(bytes),transport.request);
 assert.equal(transport.calls.filter(call=>call.op==="office.upload.complete").length,1);
 assert.equal(transport.calls.filter(call=>call.op==="office.upload.part").length,1);
});
test("cancellation before allocation sends nothing; cancellation during transfer removes only staging",async()=>{
 const bytes=payload(DOCUMENT_CHUNK_BYTES+1),unused=uploadTransport();
 await assert.rejects(upload(makeFile(bytes),unused.request,{shouldCancel:()=>true}),error=>error.cancelled===true);
 assert.equal(unused.calls.length,0);
 let cancelled=false;const transport=uploadTransport({afterPart:()=>{cancelled=true;}});
 await assert.rejects(upload(makeFile(bytes),transport.request,{shouldCancel:()=>cancelled}),error=>error.cancelled===true);
 assert.equal(transport.cancelled,true);assert.equal(transport.parts.size,0);
 assert.equal(transport.calls.filter(call=>call.op==="office.upload.part").length,1);
 assert.equal(transport.calls.some(call=>call.op==="office.upload.complete"),false);
 cancelled=false;const uncertain=uploadTransport({cancelFails:true,afterPart:()=>{cancelled=true;}});
 await assert.rejects(upload(makeFile(bytes),uncertain.request,{shouldCancel:()=>cancelled}),/cleanup could not be confirmed/);
});
test("malformed start or part acknowledgements cannot be treated as a saved document",async()=>{
 const bytes=payload(1024),file=makeFile(bytes);
 for(const result of [{id:"different",state:"complete"},{id,state:"unknown"},{id,state:"uploading",size:bytes.length,chunkSize:1024,received:[]},{id,state:"uploading",size:bytes.length,chunkSize:DOCUMENT_CHUNK_BYTES,received:[1]}])
  await assert.rejects(upload(file,async()=>({result})),/upload|response/);
 let calls=0;
 await assert.rejects(upload(file,async op=>{calls++;return op==="office.upload.begin"?{result:{id,state:"uploading",size:bytes.length,chunkSize:DOCUMENT_CHUNK_BYTES,received:[]}}:{result:{id,index:1,received:true}};}),/could not be confirmed/);
 assert.equal(calls,2);
});
test("a revoked release or cancelled download never returns a partial file",async()=>{
 const bytes=payload(DOCUMENT_CHUNK_BYTES+37),revoked=downloadTransport(bytes,{beforeRead:index=>{if(index===1)throw Object.assign(Error("Release revoked"),{status:403});}});
 await assert.rejects(download(bytes,revoked.request),error=>error.status===403);
 assert.equal(revoked.calls.length,2);
 let cancelled=false;const stopped=downloadTransport(bytes,{beforeRead:()=>{cancelled=true;}});
 await assert.rejects(download(bytes,stopped.request,{shouldCancel:()=>cancelled}),error=>error.cancelled===true);
 assert.equal(stopped.calls.length,1);
 assert.ok(stopped.calls.every(call=>call.op==="document.part"));
});
test("part integrity, part ordering, canonical encoding and final hash each gate a completed download",async()=>{
 const bytes=payload(1024);
 for(const edit of [result=>({...result,index:1}),result=>({...result,bytes:1}),result=>({...result,base64:"QR=="}),result=>({...result,sha256:"0".repeat(64)}),result=>({...result,base64:payload(1024).fill(0x62).toString("base64")})])
  await assert.rejects(download(bytes,downloadTransport(bytes,{edit}).request),/integrity|incomplete/);
 const transport=downloadTransport(bytes);
 await assert.rejects(download(bytes,transport.request,{descriptor:{...descriptor(bytes),sha256:"0".repeat(64)}}),/integrity/);
 for(const change of [{size:MAX_DOCUMENT_BYTES+1},{parts:2},{chunkSize:2*DOCUMENT_CHUNK_BYTES},{sha256:"invalid"},{mime:"text/html"}]){
  const forbidden=downloadTransport(bytes);
  await assert.rejects(download(bytes,forbidden.request,{descriptor:{...descriptor(bytes),...change}}),/response|format/);
  assert.equal(forbidden.calls.length,0);
 }
});
test("legacy inline originals and text releases preserve exact approved bytes without chunk requests",async()=>{
 const bytes=payload(2*DOCUMENT_CHUNK_BYTES);let requests=0;
 const request=async()=>{requests++;throw Error("Unexpected chunk request for legacy document");};
 const legacy=await downloadDocument({descriptor:{name:"legacy.pdf",mime:"application/pdf",base64:bytes.toString("base64")},request});
 assert.equal(digest(Buffer.from(await legacy.blob.arrayBuffer())),digest(bytes));
 const text="Exact approved text.\nSecond line — preserved.";
 const plain=await downloadDocument({descriptor:{name:"../approved.txt",mime:"text/plain",text},request});
 assert.equal(await plain.blob.text(),text);assert.equal(plain.name.includes("/"),false);assert.equal(requests,0);
});
test("invalid legacy payloads cannot silently save an empty or noncanonical original",async()=>{
 for(const base64 of ["","QR==","!!!!","A".repeat(2796208)])
  await assert.rejects(downloadDocument({descriptor:{name:"legacy.pdf",mime:"application/pdf",base64},request:async()=>{throw Error("Unexpected request");}}));
});
