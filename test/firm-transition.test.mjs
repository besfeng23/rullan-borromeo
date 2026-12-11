import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import handler from "../api/public-inquiry.mjs";
import {publicPage} from "../preview/ui/pages.js";
const read=path=>readFile(new URL("../"+path,import.meta.url),"utf8");
test("the firm identity changes inside the original homepage structure",()=>{
 const h=publicPage({mode:"firm",displayName:"OLD PRIVATE PRACTICE",credentialsOptIn:true,credentials:[{label:"OLD PRIVATE CREDENTIAL",value:"PRIVATE VALUE"}]});
 for(const text of ["Rullan-Borromeo <span>Law","Geraldine Rullan-Borromeo","Banawe Square","info@borromeo-rullan-law.com","+63 917 597 0381","counsel-hero counsel-wrap","counsel-entry-links","counsel-process-grid","counsel-prep","counsel-faq","counsel-footer"])assert.ok(h.includes(text),text);
 assert.doesNotMatch(h,/Calibugan|Tagbilaran|Bohol|OLD PRIVATE|PRIVATE VALUE|rb-home/);
 const sample=publicPage({}, {reference:true});assert.match(sample,/Sample <span>legal practice/);assert.match(sample,/data-act="inquiry"/);
});
test("original consultation form and script remain; new firm's intake fails closed",async()=>{
 const h=await read("preview/consultation.html");
 assert.match(h,/id="consultation-form"/);assert.match(h,/consultation\.css\?v=1/);assert.match(h,/consultation\.js\?v=1/);
 assert.match(h,/Rullan-Borromeo Law/);assert.match(h,/Online intake is not enabled/);
 assert.doesNotMatch(h,/firm-contact\.css|Calibugan|Tagbilaran/);
 for(const method of ["GET","POST"]){
  const res={setHeader(){},end(body){this.body=JSON.parse(body);}};
  await handler({method,headers:{}},res);
  assert.equal(res.statusCode,503);assert.match(res.body.error,/not enabled/);
 }
});
test("existing page styles remain in use and old firm analytics is detached",async()=>{
 const index=await read("preview/index.html");
 for(const css of ["style.css","heritage.css","office-workday.css","counsel-home.css"])assert.ok(index.includes(css));
 assert.doesNotMatch(index,/firm-profile\.css|public-analytics\.js/);
 for(const path of ["preview/product.html","preview/inventory.html","preview/portal.html","preview/discovery.html","preview/discovery-review.html"]){
  const h=(await read(path)).replace(/https:\/\/calibugan\.vercel\.app[^"'\s<]*/gi,"");
  assert.doesNotMatch(h,/calibugan|Tagbilaran|Rudeza Sheena/i,path);
 }
});
