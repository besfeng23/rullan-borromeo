import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";

import {publicPage} from "../preview/ui/pages.js";
const read=path=>readFile(new URL("../"+path,import.meta.url),"utf8");
test("the firm identity changes inside the original homepage structure",()=>{
 const h=publicPage({mode:"firm",displayName:"OLD PRIVATE PRACTICE",credentialsOptIn:true,credentials:[{label:"OLD PRIVATE CREDENTIAL",value:"PRIVATE VALUE"}]});
 for(const text of ["Rullan-Borromeo <span>Law","Geraldine Rullan-Borromeo","Banawe Square","info@borromeo-rullan-law.com","+63 917 597 0381","counsel-hero counsel-wrap","counsel-entry-links","counsel-process-grid","counsel-prep","counsel-faq","counsel-footer"])assert.ok(h.includes(text),text);
 assert.doesNotMatch(h,/Calibugan|Tagbilaran|Bohol|OLD PRIVATE|PRIVATE VALUE|rb-home|online intake await|intake is not yet enabled/i);
 const sample=publicPage({}, {reference:true});assert.match(sample,/Sample <span>legal practice/);assert.match(sample,/data-act="inquiry"/);
});
test("the branded and legacy forms use separate fixed same-origin intake routes", async () => {
  const html = await read("preview/consultation.html");
  assert.match(html, /id="consultation-form" method="post" action="\/api\/rullan-borromeo-inquiry"/);
  assert.match(html, /consultation\.css\?v=1/);
  assert.match(html, /src="\/rullan-borromeo-consultation\.js\?v=1"/);
  assert.match(html, /Rullan-Borromeo Law/);
  assert.doesNotMatch(html, /firm-contact\.css|Calibugan|Tagbilaran|intake is not enabled/);
  const branded = await read("preview/rullan-borromeo-consultation.js");
  const legacy = await read("preview/consultation.js");
  assert.match(branded, /openConsultationForm\("\/api\/rullan-borromeo-inquiry"\)/);
  assert.match(legacy, /openConsultationForm\("\/api\/public-inquiry"\)/);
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
