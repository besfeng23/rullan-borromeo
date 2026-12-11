import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DOCUMENT_LIMITS, DOCUMENT_OPERATIONS, documentAction, documentError, isChunkedDocument } from "../app/portal-documents.mjs";

const id="40000000-0000-4000-8000-000000000001", caseId="40000000-0000-4000-8000-000000000002";
const data=Buffer.from("%PDF-1.7\nSynthetic fixture\n%%EOF\n");
const sha256=createHash("sha256").update(data).digest("hex");
const member={scope:"live",role:"attorney",client_access:true};
const begin={scope:"live",id,caseId,name:"synthetic.pdf",mime:"application/pdf",size:data.length,sha256};
const descriptor={name:begin.name,mime:begin.mime,transfer:"chunks",size:data.length,sha256,chunkSize:DOCUMENT_LIMITS.chunkBytes,parts:1};
const part={index:0,base64:data.toString("base64"),sha256,bytes:data.length};
function fixture(membership,result={ok:true}) {
 if(arguments.length===0)membership=member;
 const calls=[];
 return {calls,run:(op,body)=>documentAction(op,body,{membership,rpc:async(name,args)=>{calls.push({name,args});return result;}})};
}
test("document begin binds only validated metadata and strips request-supplied identity and privileges",async()=>{
 const f=fixture();
 await f.run("office.upload.begin",{...begin,owner_id:"forged",recipient:"forged",client_access:true});
 assert.deepEqual(f.calls,[{name:"upload_begin",args:{s:"live",p:{id,caseId,name:begin.name,mime:begin.mime,size:data.length,sha256}}}]);
 for(const bad of [{...begin,size:0},{...begin,size:DOCUMENT_LIMITS.fileBytes+1},{...begin,size:1.5},{...begin,name:"../../case.pdf"},{...begin,name:"case.exe"},{...begin,mime:"text/html"},{...begin,sha256:"forged"}])
  await assert.rejects(f.run("office.upload.begin",bad),e=>e.status===400);
 assert.equal(f.calls.length,1);
});
test("new transfers and recipient parts enforce current scoped server membership",async()=>{
 for(const membership of [undefined,{scope:"review",role:"review_operator"},{scope:"live",role:"client"}]) {
  const f=fixture(membership);
  await assert.rejects(f.run("office.upload.begin",{...begin,role:"attorney"}),e=>e.status===403);
  assert.equal(f.calls.length,0);
 }
 for(const client_access of [undefined,false,"true",1]) {
  const f=fixture({scope:"live",role:"attorney",client_access},part);
  await assert.rejects(f.run("document.part",{scope:"live",id,index:0,client_access:true,role:"client"}),e=>e.status===403);
  assert.equal(f.calls.length,0);
 }
 const client=fixture({scope:"live",role:"client"},part);
 assert.deepEqual(await client.run("document.part",{scope:"live",id,index:0,recipient:"forged"}),part);
 assert.deepEqual(client.calls[0],{name:"document_part",args:{s:"live",release:id,part_index:0}});
 await assert.rejects(client.run("office.file.part",{scope:"live",id,index:0}),e=>e.status===403);
});
test("chunk requests are canonical, bounded and address exact indices",async()=>{
 const f=fixture();
 await assert.rejects(f.run("office.upload.part",{scope:"live",id,index:0,base64:part.base64}),e=>e.status===503);
 const forwarded=[];
 await documentAction("office.upload.part",{scope:"live",id,index:0,base64:part.base64},
  {membership:member,rpc:()=>assert.fail("No database byte fallback"),objectStore:{uploadPart:async x=>forwarded.push(x)}});
 assert.equal(forwarded[0].index,0);
 assert.deepEqual(forwarded[0].bytes,data);
 for(const invalid of [{index:-1},{index:25},{index:0.5},{base64:"QQ==\n"},{base64:"QR=="},{base64:Buffer.alloc(DOCUMENT_LIMITS.chunkBytes+1).toString("base64")}])
  await assert.rejects(f.run("office.upload.part",{scope:"live",id,index:0,base64:part.base64,...invalid}),e=>e.status===400);
 assert.equal(f.calls.length,0);
});
test("download parts must match the requested index, byte count and independently calculated digest",async()=>{
 assert.deepEqual(await fixture(member,part).run("office.file.part",{scope:"live",id,index:0}),part);
 for(const result of [{...part,index:1},{...part,bytes:1},{...part,sha256:"0".repeat(64)},{...part,base64:"invalid"}])
  await assert.rejects(fixture(member,result).run("document.part",{scope:"live",id,index:0}),e=>e.status===503);
 await assert.rejects(fixture(member,null).run("document.part",{scope:"live",id,index:0}),e=>e.status===404);
});
test("chunk descriptors and safe quota errors reject malformed or unrecognized values",()=>{
 assert.equal(isChunkedDocument(descriptor),true);
 for(const changes of [{parts:2},{size:DOCUMENT_LIMITS.fileBytes+1},{chunkSize:2*1024*1024},{sha256:"bad"},{name:"malicious.html"},{mime:"text/html"}])
  assert.equal(isChunkedDocument({...descriptor,...changes}),false);
 assert.equal(isChunkedDocument(null),false);
 assert.equal(documentError("PDC01").status,409);
 assert.equal(documentError("PDC03").status,410);
 assert.equal(documentError("PDC06").status,400);
 assert.equal(documentError("PDC07").status,503);
 for(const code of ["unknown","constructor","__proto__",undefined])assert.equal(documentError(code),null);
 assert.equal(DOCUMENT_OPERATIONS.size,6);
});
