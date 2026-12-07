import { chromium } from "playwright";
import { mkdir,writeFile } from "node:fs/promises";
const base="http://127.0.0.1:4173/";
const revision="5559d14d01eecb848badb14f171e3213502797c5";
const devices=[["desktop",1440,900,false],["iphone",390,844,true],["ipad",1024,768,true]];
const routes=[["01-practice-desk","today"],["02-matter-register","matters"],["03-calendar","calendar"],["04-tasks","tasks"],["05-intake","intake"],["06-clients","clients"],["07-documents","documents"],["08-correspondence","releases"],["09-research","research"],["10-billing","billing"],["11-settings","settings"],["12-notes","notes"]];
const tabs=[["overview","overview"],["documents","files"],["timeline","timeline"],["tasks","work"],["notes","notes"],["client-updates","updates"]];
const browser=await chromium.launch({headless:true});
await mkdir("ui-audit",{recursive:true});
const manifest=[];
const failures=[];
async function captureDevice([device,width,height,mobile]){
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile,locale:"en-PH",timezoneId:"Asia/Manila"});
 const page=await context.newPage();page.setDefaultTimeout(6000);
 const dir="ui-audit/"+device;await mkdir(dir,{recursive:true});
 const errors=[];page.on("pageerror",e=>errors.push(String(e)));
 const dialogs=()=>page.locator("dialog[open]");
 async function close(){if(await dialogs().count()){await page.keyboard.press("Escape");if(await dialogs().count())await dialogs().locator('[data-act="close"]').first().click()}}
 async function route(key){await close();await page.evaluate(k=>{location.hash=k==="today"?"#today":"#"+k},key);await page.locator(".heritage-app").waitFor({timeout:20000});await page.waitForFunction(k=>location.hash==="#"+k,key);await page.waitForTimeout(150)}
 async function shot(name,label,details={}){
  await page.evaluate(()=>document.fonts.ready);
  await page.waitForTimeout(120);
  const path=dir+"/"+name+".png";await page.screenshot({path,animations:"disabled",fullPage:false});
  const info=await page.evaluate(()=>{const d=document.querySelector("dialog[open]"),m=d||document.querySelector(".h-scroll")||document.scrollingElement;return {heading:document.querySelector("dialog[open] h2, h1")?.textContent?.trim()||"",viewport:[innerWidth,innerHeight],scrollHeight:m?.scrollHeight,clientHeight:m?.clientHeight,scrollWidth:m?.scrollWidth,clientWidth:m?.clientWidth}});
  manifest.push({device,screen:label,file:device+"/"+name+".png",route:new URL(page.url()).hash,revision,...info,...details});
  // A scrollable workspace is not a complete page capture until its bottom is documented.
  if(!await dialogs().count()){
   const sc=page.locator(".h-scroll");if(await sc.count()){
    const geom=await sc.evaluate(e=>({height:e.clientHeight,total:e.scrollHeight}));
    if(geom.total>geom.height+45){
      let pos=0,part=2;
      while(pos<geom.total-geom.height-1&&part<=5){pos=Math.min(pos+Math.max(100,geom.height-75),geom.total-geom.height);await sc.evaluate((e,v)=>e.scrollTop=v,pos);await page.waitForTimeout(90);
       const filename=name+"-scroll-"+String(part).padStart(2,"0")+".png";await page.screenshot({path:dir+"/"+filename,animations:"disabled"});
       manifest.push({device,screen:label+" (scroll continuation "+part+")",file:device+"/"+filename,route:new URL(page.url()).hash,revision,scrollTop:pos});part++;
      }
      await sc.evaluate(e=>e.scrollTop=0);
    }
   }
  }
 }
 async function attempt(label,fn){try{await fn();}catch(e){failures.push({device,screen:label,error:String(e).slice(0,400)});await close().catch(()=>{});}}
 async function click(sel,scope=page){const x=scope.locator(sel).filter({visible:true}).first();await x.waitFor({state:"visible"});await x.click()}
 async function formShot(name,label,sel,scope=page){await click(sel,scope);await dialogs().waitFor();await shot(name,label);await close()}
 await page.goto(base);await page.locator(".h-desk-heading h1").waitFor({timeout:45000});
 for(const [name,key] of routes){await attempt(name,async()=>{await route(key);await shot(name,key)})}
 await attempt("calendar views",async()=>{await route("calendar");for(const k of ["day","week","month"]){await click('[data-act="cal-view"][data-id="'+k+'"]');await shot("13-calendar-"+k,"Calendar "+k)}})
 await attempt("task filters",async()=>{await route("tasks");for(const k of ["today","overdue","completed"]){await click('[data-act="calendar-filter"][data-id="'+k+'"]');await shot("14-tasks-"+k,"Tasks "+k)}})
 await attempt("intake filters",async()=>{await route("intake");for(const k of ["all","converted"]){await click('[data-act="intake-filter"][data-id="'+k+'"]');await shot("15-intake-"+k,"Intake "+k)}})
 await attempt("matter tabs",async()=>{await route("matters");await click(".h-matter-row");for(const [name,key] of tabs){await click('[data-act="matter-tab"][data-id="'+key+'"]');await shot("16-matter-"+name,"Matter "+name)}});
 // Main navigation, popovers, work details and legal forms.
 await attempt("workspace navigation",async()=>{await route("today");await formShot("20-navigation-menu","Workspace options",mobile&&width<=760?'.h-mobile-menu':'.h-account')});
 await attempt("search",async()=>{await route("today");await formShot("21-global-search","Global record search",'.h-search')});
 await attempt("attention",async()=>{await route("today");await formShot("22-attention","Pending decisions",'.h-notification')});
 await attempt("new item",async()=>{await route("today");await formShot("23-new-item","New item menu",width<=760?'.h-new-mobile':'.h-toolbar [data-act="new-item"]')});
 await attempt("new inquiry",async()=>{await route("clients");await formShot("24-new-inquiry","New inquiry form",'[data-act="inquiry"]')});
 await attempt("schedule details",async()=>{await route("today");await click(".h-schedule-row");await dialogs().waitFor();await shot("25-schedule-detail","Schedule detail");await click('[data-act="item-options"]',dialogs());await shot("26-schedule-options","Schedule item actions");await close()});
 await attempt("new work",async()=>{await route("tasks");await formShot("27-new-work","Create work item / deadline",'[data-act="add-work"]')});
 await attempt("scan attachment",async()=>{await route("documents");await formShot("28-scan-attachment","Scan or attach document",'[data-act="scan"]')});
 await attempt("document creation",async()=>{await route("documents");await formShot("29-new-document","New working document",'[data-act="create-document"]')});
 await attempt("intake review",async()=>{await route("intake");await click('[data-act="intake-filter"][data-id="pending"]');await click('.intake-card [data-act="review"]');await dialogs().waitFor();await shot("30-intake-review","Attorney intake review");
 for(const [action,name] of [["conflict-search","conflict-search"],["conflict","conflict-decision"],["engage","engagement-decision"],["convert","open-matter"]]){await attempt(name,async()=>{const b=dialogs().locator('[data-act="'+action+'"]').first();if(await b.count()){await b.click();await shot("31-"+name,name);await close();await click('.intake-card [data-act="review"]')}})}
 await close()});
 await attempt("matter actions",async()=>{await route("matters");await click(".h-matter-row");await formShot("32-matter-actions","Matter actions",'[data-act="matter-options"]')});
 await attempt("notes form",async()=>{await route("notes");await formShot("33-add-note","Record note",'[data-act="add-note"]')});
 await attempt("release update",async()=>{await route("releases");await formShot("34-release-update","Release client update",'[data-act="release"]')});
 await attempt("revoke update",async()=>{await route("releases");const b=page.locator('[data-act="revoke"]');if(await b.count())await formShot("35-revoke-update","Revoke client update",'[data-act="revoke"]')});
 await attempt("reset confirmation",async()=>{await route("settings");await formShot("36-reset-confirmation","Reset workspace confirmation (not submitted)",'[data-act="reset"]')});
 await attempt("attorney profile",async()=>{await close();await page.goto(base+"#site");await page.waitForTimeout(350);await shot("40-attorney-profile","Public attorney access page");const b=page.locator('[data-act="consult-info"]').first();if(await b.count()){await b.click();await dialogs().waitFor();await shot("41-consultation-information","Consultation information");await close()}});
 await attempt("client portal",async()=>{await close();await page.goto(base+"#client");await page.getByRole("heading",{name:"Your legal matters",exact:true}).waitFor({timeout:25000});await shot("42-client-portal","Client-facing portal (sample role)")});
 if(errors.length)failures.push({device,screen:"browser errors",error:errors.slice(0,10).join("; ")});
 await context.close();
}
try{await Promise.all(devices.map(captureDevice))}finally{await browser.close();await writeFile("ui-audit/manifest.json",JSON.stringify({revision,source:"Locally served build of the exact production source commit; three Chromium-emulated viewport sizes, isolated sample data",captured:manifest.length,manifest,failures},null,2));console.log(JSON.stringify({screenshots:manifest.length,failures},null,2))}
