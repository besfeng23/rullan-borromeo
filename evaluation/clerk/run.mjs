// Pass the repository path as the first argument. Node 24, no packages or credentials.
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
const sha = bytes=>createHash("sha256").update(bytes).digest("hex");
const input=readFileSync(new URL("labels.json",import.meta.url));
const labelsSHA256=sha(input);
assert.equal(labelsSHA256,"6a9b1dbf341eec681af700007cb9efd64da4848adbb7e3670fdd2a78efa81aee");
const repo=resolve(process.argv[2]||".");
const detector=resolve(repo,"preview/matter-impact.js");
const {analyzeOrder}=await import(pathToFileURL(detector));
const rows=[];
const {cases}=JSON.parse(input);
for (const c of cases){
  const m={id:"record-0",summary:c.records[0][1]};
  const work=[],entries=[],releases=[];
  c.records.forEach(([kind,text,due],i)=>{
    const ptr={id:"record-"+i,case_id:m.id};
    if(kind==="task"||kind==="date")
      work.push({...ptr,kind:kind==="date"?"hearing":"task",label:text,due,state:kind==="task"?"open":"confirmed"});
    if(kind==="draft")entries.push({...ptr,kind,body:text});
    if(kind==="release")releases.push({...ptr,body:text});
  });
  const start=performance.now();
  try{
    const out=analyzeOrder({text:c.text,extractionIncomplete:!!c.incompleteSource,detail:{cases:[m],entries,work},releases,links:[]});
    const ms=performance.now()-start;
    const evidence=out.impacts.map(r=>{
      const record=c.records.findIndex(([kind],i)=>kind===r.type&&r.id==="record-"+i);
      return {record,source:r.source,excerpt:r.excerpt,verbatim:!!(r.source&&c.text.includes(r.source)&&r.excerpt&&c.records[record]?.slice(1).some(s=>s.includes(r.excerpt)))};
    });
    const found=[...new Set(evidence.map(e=>e.record))];
    rows.push({id:c.id,ms,found,missed:c.expected.filter(i=>!found.includes(i)),extra:found.filter(i=>!c.expected.includes(i)),unsupportedPairs:evidence.filter(e=>!e.verbatim).length,evidence,proposedDate:out.proposedDate??null,warnings:out.warnings,directions:out.directions});
  }catch{
    rows.push({id:c.id,ms:performance.now()-start,error:"analysis failed",missed:c.expected,extra:[]});
  }
}
const sum=(arr,fn)=>arr.reduce((n,r)=>n+fn(r),0);
const expected=sum(cases,c=>c.expected.length);
const missed=sum(rows,r=>r.missed.length);
const summary={
  orders:cases.length,expected,unrelated:sum(cases,c=>c.records.length)-expected,
  foundRelevant:expected-missed,missed,extra:sum(rows,r=>r.extra.length),
  noFlags:rows.filter(r=>r.found?.length===0).length,failures:rows.filter(r=>r.error).length,
  unsupportedPairs:sum(rows,r=>r.unsupportedPairs??0),pairCount:sum(rows,r=>r.evidence?.length??0),
  elapsedMs:sum(rows,r=>r.ms),clearDateCorrect:rows.filter((r,i)=>cases[i].date&&r.proposedDate===cases[i].date).length,
  inventedDate:rows.filter((r,i)=>!cases[i].date&&r.proposedDate).length,
  modelCalls:0,modelCostUsd:0,humanCorrectionEffort:null
};
console.log(JSON.stringify({
  method:"Synthetic agent labels. Distinct record counts within each order. Check supporting substrings literally. Elapsed time includes first cold call, excludes analysis imports and data setup. Reversal uses an independently supplied second state. No OCR, authentication, actual persistence, provider or lawyer.",
  labelsSHA256,impactSHA256:sha(readFileSync(detector)),directionsSHA256:sha(readFileSync(resolve(repo,"preview/matter-directions.js"))),runtime:process.version,summary,rows
},null,2));
