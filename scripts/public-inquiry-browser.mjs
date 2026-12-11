// Browser/UI proof with intercepted synthetic API responses. Not live delivery or database proof.
import assert from "node:assert/strict";
import {mkdir,writeFile,readFile} from "node:fs/promises";
const legacyIntake=await readFile(new URL("../test/fixtures/legacy-consultation.html",import.meta.url),"utf8");
import {chromium,webkit} from "playwright";
const engine=process.env.CALIBUGAN_QA_BROWSER||"chromium",origin=new URL(process.env.CALIBUGAN_QA_ORIGIN||"http://127.0.0.1:4173").origin;
assert.ok(["chromium","webkit"].includes(engine));
const browser=await({chromium,webkit}[engine]).launch({headless:true,...(engine==="chromium"&&process.env.CALIBUGAN_CHROMIUM?{executablePath:process.env.CALIBUGAN_CHROMIUM}:{})});
const output=process.env.CALIBUGAN_QA_OUTPUT||"screenshots",receipts=[],errors=[];await mkdir(output,{recursive:true});
try{
 for(const [width,height]of[[320,740],[390,844],[1440,1000]]){
  const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage(),sent=[];let failNext=true,prepareCount=0;
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/api/public-inquiry",async route=>{
   if(route.request().method()==="GET"){prepareCount++;return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({state:"ready",challenge:"synthetic-form-challenge"})});}
   sent.push(route.request().postDataJSON());
   if(failNext){failNext=false;return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Your request could not be confirmed. Retry this same form before starting another request."})});}
   return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({received:true,reference:"QI-ABCDEF123456"})});
  });
  await page.route(origin+"/consultation.html",route=>route.fulfill({status:200,contentType:"text/html",body:legacyIntake}));
  await page.goto(origin+"/consultation.html");await page.waitForFunction(()=>!document.querySelector('#submit-request').disabled);
  assert.ok(await page.locator('h1').isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,"no horizontal overflow");
  await page.screenshot({path:output+`/consultation-${engine}-${width}.png`,fullPage:true});
  await page.locator('[name="name"]').fill("Synthetic consultation requester");await page.locator('[name="email"]').fill("synthetic-consultation@example.test");
  await page.locator('[name="phone"]').fill("+63 900 000 0000");await page.locator('[name="category"]').selectOption("Other");
  await page.locator('[name="summary"]').fill("Fictional consultation outline for isolated browser acceptance.");await page.locator('[name="consent"]').check();
  await page.locator('#submit-request').click();await page.waitForFunction(()=>document.querySelector('#form-status').dataset.error==='true');
  assert.equal(await page.locator('[name="name"]').isDisabled(),true,"uncertain submission remains immutable");
  assert.equal(await page.locator('#confirmation').isVisible(),false,"no success before provider confirmation");
  await page.locator('#submit-request').click();await page.locator('#confirmation').waitFor({state:"visible"});
  assert.deepEqual(sent[1],sent[0],"network retry preserves exact body and request ID");
  assert.equal(await page.locator('#receipt-reference').textContent(),"QI-ABCDEF123456");
  assert.equal(await page.evaluate(()=>document.activeElement.id),"confirmation");
  assert.equal(await page.locator('[name="name"]').inputValue(),"");
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0,"no form content persisted");
  assert.equal(prepareCount,1);
  receipts.push({width,height,checks:["rendered","no horizontal overflow","explicit consent","uncertain retry immutable","minimal confirmed receipt","focus handoff","input erased","no application storage"]});
  await context.close();
 }
 assert.deepEqual(errors,[]);
 await writeFile(output+`/consultation-${engine}-acceptance.json`,JSON.stringify({engine,evidence:"Simulated API; synthetic browser input only; no hosted email, database or account claim.",receipts,errors},null,2));
 console.log(`${receipts.length} consultation viewport scenarios passed (${engine}); simulated provider responses.`);
}finally{await browser.close();}
