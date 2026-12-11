import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import handler from "../api/public-inquiry.mjs";
import {firmIdentity,firmPublicPage} from "../preview/ui/firm-public.js";
const read=path=>readFile(new URL("../"+path,import.meta.url),"utf8");
test("new public identity is sourced and isolated from the former practice",()=>{
 assert.equal(firmIdentity.name,"Rullan-Borromeo Law");
 assert.equal(firmIdentity.managingPartner,"Geraldine Rullan-Borromeo");
 assert.equal(firmIdentity.practiceAreas.length,6);
 const h=firmPublicPage();for(const s of [firmIdentity.email,firmIdentity.phone,firmIdentity.managingPartner])assert.ok(h.includes(s));
 assert.doesNotMatch(h,/Calibugan|Tagbilaran|Bohol|\/portal\.html|<form\b|<script\b/);
});
test("new contact page cannot submit to historical practice intake",async()=>{
 const h=await read("preview/consultation.html");
 assert.match(h,/Rullan-Borromeo Law/);assert.match(h,/Online submission is not enabled/);
 assert.doesNotMatch(h,/<form\b|<script\b|\/api\/|Calibugan|Tagbilaran/);
 for(const method of ["GET","POST"]){
  const res={setHeader(){},end(body){this.body=JSON.parse(body);}};
  await handler({method,headers:{}},res);
  assert.equal(res.statusCode,503);assert.match(res.body.error,/not enabled/);
 }
});
test("public product and private shells no longer use former firm surname as branding",async()=>{
 for(const path of ["preview/product.html","preview/inventory.html","preview/portal.html","preview/discovery.html","preview/discovery-review.html"]){
  const h=(await read(path)).replace(/https:\/\/calibugan\.vercel\.app[^"'\s<]*/gi,"");
  assert.doesNotMatch(h,/calibugan|Tagbilaran|Rudeza Sheena/i,path);
 }
 const index=await read("preview/index.html");assert.doesNotMatch(index,/public-analytics\.js/);
});
