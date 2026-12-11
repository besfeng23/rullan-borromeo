import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const { chromium, webkit }=await import(process.env.CALIBUGAN_PLAYWRIGHT_MODULE||"playwright");
const engine=process.env.CALIBUGAN_QA_BROWSER||"chromium";
const browser=await ({chromium,webkit}[engine]).launch({headless:true,...(engine==="chromium"?{args:["--no-sandbox"]}:{})});
const origin="http://127.0.0.1:4173";
const out=process.env.CALIBUGAN_QA_OUTPUT||"screenshots";
await mkdir(out,{recursive:true});
try{
 for(const [width,height] of [[320,740],[390,844],[768,1024],[1440,1000]]){
  const context=await browser.newContext({viewport:{width,height},serviceWorkers:"block"});
  const unexpected=[],failed=[],errors=[];
  await context.route("**/*",route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin||url.pathname.startsWith("/api/")){unexpected.push(url.pathname);return route.abort();}
   return route.continue();
  });
  const page=await context.newPage();
  page.on("response",r=>{if(r.status()>=400)failed.push(r.url());});
  page.on("pageerror",e=>errors.push(e.message));
  for(const path of ["/inventory","/inventory/","/inventory.html"]){
   const response=await page.goto(origin+path,{waitUntil:"networkidle"});
   assert.equal(response.status(),200);
   await page.evaluate(()=>document.fonts.ready);
   assert.equal(await page.locator("h1").count(),1);
   assert.equal(await page.locator("script,form,iframe").count(),0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   assert.equal(await page.locator(".contents a").count(),5);
   for(const a of await page.locator(".contents a").all()){
    const href=await a.getAttribute("href");await a.click();
    assert.equal(await page.evaluate(()=>location.hash),href);
    assert.equal(await page.locator(href).count(),1);
   }
   assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  }
  await page.goto(origin+"/inventory");
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:out+"/inventory-"+engine+"-"+width+".png",fullPage:true});
  assert.deepEqual(unexpected,[]);assert.deepEqual(failed,[]);assert.deepEqual(errors,[]);
  await context.close();
 }
 console.log("Inventory browser acceptance passed: "+engine+"; all route variants; 320/390/768/1440px.");
}finally{await browser.close();}
