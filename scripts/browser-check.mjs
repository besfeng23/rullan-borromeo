import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { chromium } from "playwright";

const origin = process.env.CALIBUGAN_QA_ORIGIN || "http://127.0.0.1:4173";
const executablePath = process.env.CALIBUGAN_CHROMIUM || undefined;
const browser = await chromium.launch({ headless: true, executablePath });
const output = process.env.CALIBUGAN_QA_OUTPUT || "screenshots";
const errors = [];
const receipts = [];
const dimensions = [[1440,900,"mac"], [1024,768,"ipad"], [390,844,"iphone"]];
const surfaces = [
  ["today", /^Desk$/i], ["workspace", /^Google Workspace$/i], ["matters", /matters/i], ["calendar", /docket/i],
  ["tasks", /docket/i], ["clients", /clients/i], ["intake", /clients|inquiries/i],
  ["releases", /client updates|matters/i], ["notes", /notes|matters/i],
  ["billing", /billing/i], ["research", /research/i], ["settings", /settings/i],
  ["site", /Atty\. Rudeza Sheena A\. Calibugan/i], ["client", /your.*matter|client portal|case updates/i],
];
const exact = (s) => typeof s === "string";
const visible = (l) => l.filter({visible:true}).first();
const heading = (p,n) => visible(p.getByRole("heading",{name:n,exact:exact(n)}));
const pageHeading = (p,n) => visible(p.getByRole("heading",{level:1,name:n,exact:exact(n)}));
const dialog = (p) => p.locator("dialog[open]");
const btn = (p,n,scope=p) => visible(scope.getByRole("button",{name:n,exact:exact(n)}));
const opened = (p) => dialog(p).waitFor({state:"visible"});
const goto = (p,hash) => p.goto(origin + "/#" + hash);
const ready = (p,hash,expected) => async () => {
  await goto(p,hash); await pageHeading(p,expected).waitFor();
  if (hash === "client") await p.locator('html[data-client-connection="ready"]').waitFor({timeout:45000});
  else if (hash !== "site") await p.locator('html[data-workspace-connection="ready"]').waitFor({timeout:45000});
  const alias={calendar:/^Week$/i,tasks:/^Tasks$/i,intake:/Inquiries & conflicts/i}[hash];
  if(alias)await visible(p.getByRole("button",{name:alias,pressed:true})).waitFor();
};
const capture = async (p,n) => {await p.evaluate(()=>document.fonts.ready.then(()=>true));await p.screenshot({path:output+"/"+n+".png",animations:"disabled"});};
const textfield=(scope,name)=>scope.locator(`[name="${name}"]`).first();
const readyText=(p,t)=>p.getByText(t,{exact:true}).first().waitFor({state:"visible"});
const finish=async(p,n)=>{await btn(p,n,dialog(p)).click();await dialog(p).waitFor({state:"hidden"});};
const widthCheck=async(p,route,device)=> {
  const dims=await p.evaluate(()=>({ width:document.documentElement.clientWidth, scroll:document.documentElement.scrollWidth }));
  assert.ok(dims.scroll<=dims.width,`Horizontal overflow at ${device} #${route}: ${dims.scroll} > ${dims.width}`);
  return dims;
};
const openPage = async (width,height) => {
  const p=await browser.newPage({viewport:{width,height},isMobile:width!==1440,hasTouch:width!==1440,deviceScaleFactor:1,permissions:["clipboard-read","clipboard-write"],acceptDownloads:true});
  p.setDefaultTimeout(13000);
  p.on("pageerror",(e)=>errors.push(e.message));
  p.on("console",(m)=>{if(m.type()==="error") errors.push(m.text());});
  return p;
};
const openPrimary = async (p,hash,name) => {await ready(p,hash,name)();};

await mkdir(output,{recursive:true});
let stage = "startup";
let current;
try {
 for (const [width,height,device] of dimensions) {
  const p=await openPage(width,height); current=p;
  stage=device+" all routes";
  for(const [route,expected] of surfaces) {
   await ready(p,route,expected)();
   const dims=await widthCheck(p,route,device);
   if(route==="today"){
    await heading(p,"Deadline watch").waitFor();
    await p.locator("#desk-google-feed").getByText("Office Google authorization is not configured.").waitFor();
    assert.equal(await p.locator(".desk-google-grid").count(),0,"No fabricated Google records when disabled");
   }
   if(route==="workspace"){
    await heading(p,"Firm Google Workspace isn’t connected").waitFor();
    for(const name of ["Google Drive","Google Calendar","Gmail","Google Contacts","Google Tasks"])
      await heading(p,name).waitFor();
   }
   if(route==="site") {
    const title=await heading(p,expected).innerText();
    assert.equal(title.replace(/\s+/g," ").trim(),"Atty. Rudeza Sheena A. Calibugan");
    assert.doesNotMatch(await p.locator("body").innerText(),/82564|notarial services|lufrance/i);
    assert.equal(await p.locator(".h-sidebar:visible,.h-mobile-nav:visible").count(),0);
    const inquiry=btn(p,"Open inquiry form");
    const inquiryBox=await inquiry.boundingBox();
    assert.ok(inquiryBox&&inquiryBox.height>=44&&inquiryBox.y+inquiryBox.height<height,"Inquiry action must fit on the first screen");
    await btn(p,"How inquiries are reviewed").click();
    assert.equal(await p.locator("#intake-process").evaluate(el=>document.activeElement===el), true);
    const faq=p.getByText("Can I book an appointment here?",{exact:true});
    await faq.click(); await p.getByText(/This page is not accepting live inquiries or bookings/).waitFor({state:"visible"});
    await faq.click();
    await p.evaluate(()=>window.scrollTo(0,0));
   }
   if(route==="client") assert.equal(await p.locator(".h-sidebar:visible,.h-mobile-nav:visible").count(),0);
   receipts.push({device,route,...dims});
   if(["today","matters","calendar","clients","site","client"].includes(route)) await capture(p,device+"-"+route);
  }
  stage=device+" public homepage default";
  await p.goto(origin + "/");
  await pageHeading(p,/Atty\. Rudeza Sheena A\. Calibugan/i).waitFor();
  assert.equal(await p.locator('[data-surface="office"]').count(),0);
  await widthCheck(p,"public homepage",device);
  await capture(p,device+"-homepage");
  await p.locator('a[data-act="surface"][data-id="today"]:visible').first().click();
  await pageHeading(p,"Desk").waitFor();
  await p.locator('html[data-workspace-connection="ready"]').waitFor({timeout:45000});
  stage=device+" decision order";
  await openPrimary(p,"today",/^Desk$/i);
  const review=p.getByTestId("first-decision");
  await review.waitFor();
  const decision=await review.boundingBox();
  assert.ok(decision && decision.y+Math.min(decision.height,60) < height-56,`Decision section not visible on first ${device} screen`);
  if(device==="iphone") assert.ok(decision.y<height*.47,"The first decision should be in the top half of the phone, not behind dashboard furniture");
  const todayDocket=heading(p,/today.s docket/i);
  if(device==="iphone" && await todayDocket.isVisible()){
    const docket=await todayDocket.boundingBox();
    assert.ok(docket && decision.y<docket.y,"The first decision should appear before the schedule");
  }
  const queue=p.getByRole("region",{name:"Needs a decision"});
  const conflict=visible(queue.locator('[data-act="review"]'));
  const proposed=visible(queue.locator('[data-act="update-work"]'));
  for(const [name,action] of [["Conflict review", conflict],["Date review",proposed]]){
    const box=await action.boundingBox();
    assert.ok(box && box.height>=44 && box.y+box.height<=height,`${name} must be visible and tappable without scrolling on ${device}`);
    await action.click(); await opened(p);
    await p.keyboard.press("Escape"); await dialog(p).waitFor({state:"hidden"});
  }
  const firstSlot=await p.locator(".desk-docket .agenda-row").first().boundingBox();
  assert.ok(firstSlot&&firstSlot.y+firstSlot.height<=height,"First docket item must fit on the opening screen");
  assert.equal(await p.locator(".h-stat:visible").count(),0,"Decorative KPI cards must not precede legal decisions");
  if(device==="iphone"){
   assert.equal(await p.locator(".phone-bar,.h-mobile-nav,.mobile-bottom-nav").count(),0,"No bottom navigation markup on phone");
   const switcher=p.getByTestId("phone-nav-trigger").or(p.getByTestId("mobile-nav-trigger"));
   const menu=p.getByTestId("phone-nav").or(p.getByTestId("mobile-nav-menu"));
   assert.match(await switcher.innerText(),/\bMenu\b/i);
   await menu.waitFor({state:"hidden"});
   const target=await switcher.boundingBox();
   assert.ok(target && target.y<70&&target.width>=44&&target.height>=44,"Section switcher must be in the header with a 44px tap target");
   await switcher.tap();await menu.waitFor({state:"visible"});
   await p.waitForFunction(()=>{const p=document.querySelector('[data-testid="phone-nav"],[data-testid="mobile-nav-menu"]');return p && Math.abs(p.getBoundingClientRect().left)<2;});
   const menuBounds=await menu.boundingBox();
   assert.ok(menuBounds && Math.abs(menuBounds.x)<2 && menuBounds.width>=220 && menuBounds.width<=width*.90 && menuBounds.height>=height*.75,"Navigation must be a usable left side panel, leaving room to dismiss it");
   for(const name of ["Desk","Matters","Docket","Clients"]){
     const navItem=visible(menu.getByRole("button",{name,exact:true}).or(menu.getByRole("link",{name,exact:true})));
     const bb=await navItem.boundingBox();
     assert.ok(bb && bb.width>=44&&bb.height>=44,"Main destination touch target below 44px: "+name);
   }
   await capture(p,device+"-side-panel");
   await p.keyboard.press("Escape");await menu.waitFor({state:"hidden"});
   await switcher.tap();await menu.waitFor({state:"visible"});
   await visible(menu.getByRole("button",{name:"Matters",exact:true}).or(menu.getByRole("link",{name:"Matters",exact:true}))).tap();
   await pageHeading(p,/^Matters$/i).waitFor();await menu.waitFor({state:"hidden"});
   assert.match(await switcher.innerText(),/\bMenu\b/i);
   assert.equal(await p.locator(".phone-bar,.h-mobile-nav,.mobile-bottom-nav").count(),0);
  }
  stage=device+" drawer and focus";
  await p.keyboard.press("Control+k");await opened(p);
  await widthCheck(p,"command-palette",device);
  await p.keyboard.press("Escape");await dialog(p).waitFor({state:"hidden"});
  await openPrimary(p,"calendar",/docket/i);
  const trigger=visible(p.locator('[data-act="add-deadline"]'));
  await trigger.click();await opened(p);
  const bounds = await dialog(p).evaluate(d=>{
    const header=d.querySelector(".modal-head,header,.sheet-head,.drawer-head");
    const footer=d.querySelector(".drawer-footer,footer,.form-actions,.sheet-foot,.drawer-foot");
    const scrollable=[...d.querySelectorAll("*")].filter(e=>{
      const css=getComputedStyle(e);
      return /auto|scroll/.test(css.overflowY)&&e.clientHeight>0&&e.scrollHeight>e.clientHeight+1&&e.tagName!=="TEXTAREA";
    });
    return {windowWidth:innerWidth,windowHeight:innerHeight,rect:d.getBoundingClientRect().toJSON(),
      headerY:header?.getBoundingClientRect().top,footerBottom:footer?.getBoundingClientRect().bottom,
      scrollable:scrollable.length,outerLocked:[document.body,document.documentElement].some(el=>["hidden","clip"].includes(getComputedStyle(el).overflowY))};
  });
  assert.ok(bounds.rect.width<=bounds.windowWidth && bounds.rect.bottom<=bounds.windowHeight+1,"Drawer exceeds visible viewport");
  assert.ok(bounds.scrollable<=1,"Drawer contains multiple vertical scroll regions");
  assert.ok(bounds.outerLocked,"Workspace background was not locked when drawer opened");
  const actionPlacement=await dialog(p).evaluate(d=>{
    const head=d.querySelector(".modal-head"), foot=d.querySelector(".drawer-footer"), body=d.querySelector(".drawer-body");
    if(!head||!foot||!body)return null;
    const before=[head.getBoundingClientRect().top,foot.getBoundingClientRect().bottom];
    body.scrollTop=body.scrollHeight;
    const after=[head.getBoundingClientRect().top,foot.getBoundingClientRect().bottom];
    body.scrollTop=0;
    return {before,after};
  });
  assert.ok(actionPlacement,"Drawer must have one named content body and pinned header/footer");
  assert.deepEqual(actionPlacement.before,actionPlacement.after,"Heading or actions move while form body scrolls");
  if(bounds.footerBottom!==undefined)assert.ok(bounds.footerBottom<=bounds.windowHeight,"Drawer actions off viewport");
  await widthCheck(p,"deadline drawer",device);
  await capture(p,device+"-deadline-drawer");
  await p.keyboard.press("Escape");await dialog(p).waitFor({state:"hidden"});
  assert.equal(await trigger.evaluate(el=>el===document.activeElement),true,"Drawer did not restore focus");
  await openPrimary(p,"matters",/matters/i);
  const item=visible(p.getByTestId("matter-list").getByText("MAT-2026-014",{exact:true}));
  if(await item.isVisible()) await item.click();
  await p.locator(".matter-split.show-detail").waitFor({state:"visible"});
  const detail=p.getByTestId("matter-detail");
  const list=p.getByTestId("matter-list");
  await detail.waitFor({state:"visible"});
  if(device!=="iphone"){
    assert.ok(await list.isVisible(),"iPad and desktop need simultaneous master and detail");
    const [masterRect,detailRect]=await Promise.all([list.boundingBox(),detail.boundingBox()]);
    assert.ok(masterRect && detailRect && masterRect.x+masterRect.width<=detailRect.x+2,"Matter list and detail should be side by side");
  }
  for(const tab of [/^brief$/i,/^files$/i,/^activity$/i,/^client updates$/i])await btn(p,tab).waitFor();
  const upNext=detail.getByTestId("matter-next");
  const [dateBox,taskBox,briefBox]=await Promise.all([
    upNext.getByRole("button",{name:/view date/i}).boundingBox(),
    upNext.getByRole("button",{name:/open task/i}).boundingBox(),
    heading(detail,"Matter brief").boundingBox(),
  ]);
  assert.ok(dateBox&&taskBox&&briefBox&&dateBox.height>=44&&taskBox.height>=44
    &&dateBox.y+dateBox.height<=height&&taskBox.y+taskBox.height<=height
    &&dateBox.y<briefBox.y&&taskBox.y<briefBox.y,"Matter date and next action must be actionable above the brief on the first screen");
  await upNext.getByRole("button",{name:/open task/i}).click(); await opened(p);
  await p.keyboard.press("Escape"); await dialog(p).waitFor({state:"hidden"});
  await widthCheck(p,"matter detail",device);
  await capture(p,device+"-matter-detail");
  await p.close();
 }
 const p=await openPage(1440,900); current=p;
 stage="public consultation";
 await openPrimary(p,"site",/Atty\. Rudeza Sheena A\. Calibugan/i);
 const start=visible(p.locator('[data-act="inquiry"]'));
 await start.click(); await opened(p);
 const enquiry=dialog(p);
 await textfield(enquiry,"name").fill("Synthetic Browser Reviewer");
 await textfield(enquiry,"email").fill("browser.qa@client.example");
 await textfield(enquiry,"otherParty").fill("Fictional Harbor Counterparty");
 await textfield(enquiry,"summary").fill("Synthetic matter for end-to-end review.");
 await textfield(enquiry,"consent").check();
 await btn(p,"Save in this browser",enquiry).click();
 await p.getByTestId("consultation-receipt").waitFor({state:"visible"});
 assert.match(await p.getByTestId("consultation-receipt").innerText(),/^[a-f0-9-]{36}$/i);
 await p.keyboard.press("Escape");await dialog(p).waitFor({state:"hidden"});
 await openPrimary(p,"intake",/clients|inquiries/i);
 const row=visible(p.locator(".row-record,.intake-card,.h-intake-row,.review-row,[data-inquiry]").filter({hasText:"Synthetic Browser Reviewer"}));
 stage="inquiry follow-up ownership";
 await btn(p,"Set follow-up",row).click(); await opened(p);
 await textfield(dialog(p),"owner").selectOption("coordinator");
 await textfield(dialog(p),"due").fill("2031-07-20");
 await finish(p,"Save follow-up");
 await row.getByText(/Office coordinator · Due/).waitFor({state:"visible"});
 await openPrimary(p,"today",/^Desk$/i);
 const replies=p.getByRole("region",{name:"Replies to make"});
 await replies.getByText("Synthetic Browser Reviewer",{exact:true}).waitFor({state:"visible"});
 await btn(p,"Open follow-up",replies).click(); await opened(p);
 assert.equal(await textfield(dialog(p),"due").inputValue(),"2031-07-20");
 await textfield(dialog(p),"state").selectOption("replied");
 await finish(p,"Save follow-up");
 await replies.waitFor({state:"hidden"});
 await openPrimary(p,"intake",/clients|inquiries/i);
 await row.getByText(/Reply recorded · Office coordinator/).waitFor({state:"visible"});
 const review=async()=>{await visible(row.locator('[data-act="review"]').or(row.getByRole("button",{name:/review inquiry|open inquiry/i}))).click();await opened(p);};
 stage="conflict and engagement review";
 await review();
 const reviewForm=dialog(p).locator("#review-form");
 await reviewForm.waitFor();
 await btn(p,"Search parties",reviewForm).click();
 await reviewForm.locator("#conflict-results").getByText(/matching records|potential matches/i).waitFor();
 await reviewForm.getByLabel(/conflict decision/i).selectOption("hold");
 await reviewForm.getByLabel(/attorney rationale/i).fill("INTERNAL CONFLICT RATIONALE — never public");
 await finish(p,"Save review");
 await review();
 await reviewForm.getByLabel(/conflict decision/i).selectOption("clear");
 await reviewForm.getByLabel(/attorney rationale/i).fill("INTERNAL CONFLICT RATIONALE — cleared on review");
 await reviewForm.getByLabel(/approve engagement/i).check();
 await textfield(reviewForm,"engagementRationale").fill("Synthetic engagement approved after documented review.");
 await btn(p,"Save review",reviewForm).click();
 stage="matter opening";
 await btn(p,"Open matter",dialog(p)).click();
 await textfield(dialog(p),"title").fill("Browser acceptance matter");
 await finish(p,"Create matter");
 await readyText(p,"Browser acceptance matter");
 const matter=await p.evaluate(()=>location.hash.slice(1));
 assert.match(matter,/^matter\//);
 stage="deadline proposal and confirmation";
 await goto(p,"calendar");
 await btn(p,/add deadline|new deadline/i).click();await opened(p);
 const dv=await textfield(dialog(p),"matter").locator("option").filter({hasText:"Browser acceptance matter"}).first().getAttribute("value");
 assert.ok(dv,"New matter selectable for deadline");
 await textfield(dialog(p),"matter").selectOption(dv);
 await textfield(dialog(p),"label").fill("Private deadline not released");
 await textfield(dialog(p),"source").fill("Synthetic written source");
 await dialog(p).getByText("Date helper",{exact:true}).click();
 await textfield(dialog(p),"anchor").fill("2030-01-01");
 await textfield(dialog(p),"offset").fill("15");
 await btn(p,"Use calculated date",dialog(p)).click();
 assert.equal(await textfield(dialog(p),"due").inputValue(),"2030-01-16","Date helper should propose an editable date");
 await textfield(dialog(p),"due").fill("2030-01-11");
 await finish(p,"Save proposed deadline");
 await openPrimary(p,"calendar",/docket/i);
 const dateRow=visible(p.locator(".row-record").filter({hasText:"Private deadline not released"}));
 await dateRow.getByText("Proposed",{exact:true}).waitFor();
 await visible(dateRow.locator('[data-act="update-work"]')).click();await opened(p);
 await dialog(p).locator('input[type="checkbox"]').first().check();await finish(p,/^confirm$|confirm date/i);
 stage="visual draft editor and saved formatting";
 await goto(p,matter);
 await btn(p,/^files$/i).click();
 await visible(p.locator('[data-act="document"]')).click(); await opened(p);
 await textfield(dialog(p),"name").fill("Synthetic Browser Draft");
 const rich=dialog(p).getByTestId("draft-editor");
 await rich.fill("Keep the exact words");
 await rich.press("Control+a");
 await btn(p,"Bold",dialog(p)).click();
 assert.match(await rich.locator("strong,b").first().innerText(),/Keep the exact words/);
 assert.equal((await rich.innerText()).trim(),"Keep the exact words","No visible markup when formatting");
 await textfield(dialog(p),"review_note").fill("PRIVATE DRAFT QA NOTE");
 await finish(p,"Save document");
 await btn(p,/^synthetic browser draft/i).click();await opened(p);
 assert.match(await dialog(p).locator(".draft-paper strong,.draft-paper b").innerText(),/Keep the exact words/);
 await p.keyboard.press("Escape");await dialog(p).waitFor({state:"hidden"});
 stage="recipient-only release and revoke";
 await goto(p,matter);
 await btn(p,/^client updates$/i).click();
 await btn(p,/release (?:client )?update|share with client|new client update/i).click();await opened(p);
 if(await textfield(dialog(p),"email").isVisible())await textfield(dialog(p),"email").fill("client@example.test");
 await textfield(dialog(p),"body").fill("Synthetic counsel update to verify sharing.");
 const approval=dialog(p).locator('input[name="approved"]');
 if(await approval.isVisible())await approval.check();
 await finish(p,/release update|share update|release to client|release client update/i);
 await openPrimary(p,"client",/your.*matter|client portal|case updates/i);
 await readyText(p,"Synthetic counsel update to verify sharing.");
 assert.equal(await p.getByRole("heading",{name:"Your matter updates",exact:true}).count(),1);
 assert.equal(await p.locator(".client-entry").filter({hasText:"Synthetic counsel update to verify sharing."}).count(),1);
 assert.doesNotMatch(await p.locator("body").innerText(),/INTERNAL CONFLICT RATIONALE|Private deadline not released|PRIVATE DRAFT QA NOTE|Synthetic Browser Draft/);
 await goto(p,matter);await btn(p,/^client updates$/i).click();
 const revoke=btn(p,/revoke(?: client release| update)?/i);await revoke.click();await opened(p);
 const revokeConfirm=dialog(p).locator('input[type="checkbox"]').first();
 if(await revokeConfirm.isVisible())await revokeConfirm.check();
 await finish(p,/^revoke$|revoke update|revoke release/i);
 await openPrimary(p,"client",/your.*matter|client portal|case updates/i);
 assert.equal(await p.getByText("Synthetic counsel update to verify sharing.",{exact:true}).count(),0);
 receipts.push({flow:"public consultation → conflict search/clearance → engagement → matter → proposed/confirmed deadline → release/revoke → client exclusion",passed:true});
 stage="practice identity, opt-in credentials and exact pleading copy";
 await openPrimary(p,"settings",/settings/i);
 await visible(p.locator('[data-act="practice-edit"]')).click();await opened(p);
 await textfield(dialog(p),"mode").selectOption("firm");
 await textfield(dialog(p),"firmName").fill("Fictional Browser Partnership");
 await textfield(dialog(p),"credentialsOptIn").check();
 await finish(p,"Save settings");
 await readyText(p,"Partnership preview");
 await visible(p.locator('[data-act="pleading"]')).click();await opened(p);
 const pleading=await dialog(p).locator("#pleading-text").innerText();
 assert.match(pleading,/Atty\. Rudeza Sheena A\. Calibugan/);
 await btn(p,"Copy exact text",dialog(p)).click();
 assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),pleading);
 await p.keyboard.press("Escape");await dialog(p).waitFor({state:"hidden"});
 await openPrimary(p,"site",/Atty\. Rudeza Sheena A\. Calibugan/i);
 await heading(p,"Attorney credentials").waitFor();
 assert.doesNotMatch(await p.locator("body").innerText(),/Fictional Browser Partnership/,"Unconfirmed partner name should not become a public claim");
 stage="workspace reset";
 await openPrimary(p,"settings",/settings/i);
 await btn(p,/reset sample workspace|reset workspace|reset sample data/i).click();await opened(p);
 const resetConfirm=dialog(p).locator('input[type="checkbox"]').first();
 if(await resetConfirm.isVisible())await resetConfirm.check();
 await finish(p,/reset sample workspace|reset workspace|reset sample data|^reset$/i);
 await openPrimary(p,"intake",/clients|inquiries/i);
 assert.equal(await p.getByText("Synthetic Browser Reviewer",{exact:true}).count(),0,"Reset must remove user-created fixtures");
 await openPrimary(p,"site",/Atty\. Rudeza Sheena A\. Calibugan/i);
 assert.equal(await heading(p,"Attorney credentials").count(),0,"Reset must restore explicit credential opt-in to OFF");
 stage="mobile startup recovery";
 const recoveryContext = await browser.newContext({ viewport:{width:390,height:844}, isMobile:true, hasTouch:true });
 const recoveryPage = await recoveryContext.newPage();
 let workerLoads = 0;
 await recoveryPage.route("**/assets/demo/worker.js*", async route => {
   if (++workerLoads === 1) await route.fulfill({ contentType:"application/javascript", body:"self.onmessage=()=>{};" });
   else await route.continue();
 });
 await recoveryPage.goto(origin + "/#today");
 // The Desk and navigation must open even if the first worker never answers.
 await recoveryPage.getByRole("heading",{name:"Desk",exact:true}).waitFor({timeout:10000});
 await recoveryPage.locator('html[data-workspace-connection="connecting"]').waitFor();
 assert.ok(await recoveryPage.getByText("Panglao estate · Transfer of title",{exact:true}).first().isVisible());
 await recoveryPage.getByRole("button",{name:"Menu",exact:true}).click();
 await recoveryPage.locator("#phone-nav").getByRole("button",{name:"Matters",exact:true}).click();
 await recoveryPage.getByRole("heading",{name:"Matters",exact:true,level:1}).waitFor({timeout:5000});
 await recoveryPage.getByRole("button",{name:"Use temporary workspace",exact:true}).click();
 await recoveryPage.locator('html[data-workspace-connection="ready"]').waitFor({timeout:45000});
 assert.equal(await recoveryPage.locator("html").getAttribute("data-workspace-storage"),"temporary");
 await recoveryContext.close();
 const blockedContext = await browser.newContext({ viewport:{width:390,height:844}, isMobile:true, hasTouch:true });
 const blockedPage = await blockedContext.newPage();
 await blockedPage.addInitScript(() => {
   const get = Storage.prototype.getItem;
   Storage.prototype.getItem = function(k) {
     if (k === "lp-demo-browser-v1" || k === "lp-calibugan-reference-v1") throw new DOMException("Blocked","SecurityError");
     return get.call(this,k);
   };
 });
 await blockedPage.goto(origin + "/#today");
 await blockedPage.getByRole("heading",{name:"Desk",exact:true}).waitFor({timeout:45000});
 await blockedPage.locator('html[data-workspace-connection="ready"]').waitFor({timeout:45000});
 assert.equal(await blockedPage.locator("html").getAttribute("data-workspace-storage"),"temporary");
 await blockedContext.close();
 stage="client portal first paint and navigation with silent worker";
 const clientContext = await browser.newContext({ viewport:{width:390,height:844}, isMobile:true, hasTouch:true });
 const clientPage = await clientContext.newPage();
 await clientPage.route("**/assets/demo/worker.js*", route => route.fulfill({contentType:"application/javascript",body:"self.onmessage=()=>{};"}));
 await clientPage.goto(origin + "/");
 await pageHeading(clientPage,/Atty\. Rudeza Sheena A\. Calibugan/i).waitFor();
 await clientPage.locator('[data-act="surface"][data-id="client"]:visible').first().click();
 await pageHeading(clientPage,"Your matter updates").waitFor({timeout:5000});
 await clientPage.locator('html[data-client-connection="connecting"]').waitFor({timeout:5000});
 assert.equal(await clientPage.locator('.client-entry,[data-act="download"],[data-surface="office"]').count(),0);
 assert.doesNotMatch(await clientPage.locator("body").innerText(),/No items have been shared with you|PRIVATE DRAFT QA NOTE/);
 await widthCheck(clientPage,"client connecting","mobile");
 await capture(clientPage,"mobile-client-connecting");
 await visible(clientPage.getByRole("link",{name:"Attorney profile",exact:true})).click({timeout:5000});
 await pageHeading(clientPage,/Atty\. Rudeza Sheena A\. Calibugan/i).waitFor({timeout:5000});
 await clientPage.goto(origin + "/#client");
 await pageHeading(clientPage,"Your matter updates").waitFor({timeout:5000});
 await btn(clientPage,"Use temporary workspace").click({timeout:5000});
 await pageHeading(clientPage,"Your matter updates").waitFor({timeout:5000});
 assert.equal(await clientPage.locator('[data-surface="office"],[data-act="download"]').count(),0);
 await clientContext.close();
 receipts.push({flow:"reference client view opens and navigates on mobile while the database worker is silent",passed:true});
 stage="independent authenticated portal UI";
 const secureContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const securePage=await secureContext.newPage(); current=securePage;
 securePage.on("pageerror",error=>errors.push(error.message));
 let authenticated=false,releaseRows=[],caseRows=[],workRows=[],entryRows=[],fileRows=[],linkRows=[],officeFailure=false,delayedOfficeFailure=null;
 const uploadRows=new Map();
 const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
 const fileDescriptor=file=>file?.transfer==="chunks"?{name:file.name,mime:file.mime,transfer:"chunks",size:file.bytes,sha256:file.sha256,chunkSize:1048576,parts:Math.ceil(file.bytes/1048576)}:file;
 const mockAccount={email:"review@example.test",name:"QA reviewer"};
 let mockMemberships=[{scope:"review",role:"review_operator",name:mockAccount.name,client_access:false}];
 
 const reviewId="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
 const liveCaseRows=[{id:"bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",recipient_id:reviewId,file_ref:"QA-LIVE-001",title:"QA live matter",category:"Synthetic review",parties:"Fictional live-scope fixture",summary:"Private live-scope facts",stage:"engaged"}];
 const liveReleaseRows=[{id:"cccccccc-cccc-4ccc-cccc-cccccccccccc",kind:"update",title:"Attorney update",matterLabel:"QA live client matter",body:"Only live-scope approved content.",created_at:"2026-12-08T00:00:00Z"}];
 const portalRequests=[];
 let liveReadFailure=false;
 let workerRequests=0;
 await securePage.route("**/assets/demo/worker.js*",route=>{workerRequests++;return route.abort();});
 await securePage.route("**/api/client-portal",async route=>{
   const b=route.request().postDataJSON();let data={};
   portalRequests.push({op:b.op,scope:b.scope});
   if(b.op!=="state"&&!b.op.startsWith("auth.")){
     const member=mockMemberships.find(m=>m.scope===b.scope);
     const officeOp=b.op.startsWith("office")||["author","publish","revoke"].includes(b.op);
     const recipientOp=["client","document","document.part"].includes(b.op);
     const canAuthor=member&&["attorney","review_operator"].includes(member.role);
     const canReceive=member&&(member.role==="client"||(member.scope==="review"&&member.role==="review_operator")||(member.scope==="live"&&member.role==="attorney"&&member.client_access===true));
     if(!authenticated||!member||(officeOp&&!canAuthor)||(recipientOp&&!canReceive)){
       await route.fulfill({status:403,contentType:"application/json",body:JSON.stringify({error:"No approved access to this workspace."})});
       return;
     }
     // Separate synthetic stores make accidental live/review carry-over observable.
     if(b.scope==="live"){
       if(liveReadFailure&&["office","office.detail"].includes(b.op)){
         liveReadFailure=false;
         await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Live records are temporarily unavailable."})});
         return;
       }
       if(["office","office.detail"].includes(b.op))data={result:{cases:b.op==="office.detail"?liveCaseRows.filter(c=>c.id===b.id):liveCaseRows,work:[],entries:[],files:[],links:[],activity:[],recipients:[{id:reviewId,name:member.name}]}};
       else if(b.op==="client")data={result:liveReleaseRows};
       else if(b.op==="author")data={result:{recipients:[{id:reviewId,name:member.name}],releases:liveReleaseRows}};
       else if(b.op==="office.workflow"&&b.action==="read")data={result:{current:null,versions:[],history:[],canApprove:true,canDefine:true}};
       else if(b.op==="invitation.list")data={result:[]};
       else{
         await route.fulfill({status:400,contentType:"application/json",body:JSON.stringify({error:"Unexpected live-scope operation in this read-only UI fixture."})});
         return;
       }
       await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(data)});
       return;
     }
   }
   if(delayedOfficeFailure&&["office","office.detail"].includes(b.op)){
     const delayed=delayedOfficeFailure;delayedOfficeFailure=null;
     delayed.started();await delayed.release;
     await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Superseded matters request failed."})});
     return;
   }
   if(officeFailure&&["office","office.detail"].includes(b.op)){
     officeFailure=false;
     await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Records are temporarily unavailable."})});
     return;
   }
   if(b.op==="state")data=authenticated?{state:"ready",account:mockAccount,memberships:mockMemberships}:{state:"signed_out"};
   else if(b.op==="auth.password"){authenticated=true;data={state:"signed_in"};}
   else if(["office","office.detail"].includes(b.op))data={result:{cases:caseRows,work:workRows,entries:entryRows,files:fileRows.map(({base64,...f})=>f),links:linkRows,activity:[],recipients:[{id:reviewId,name:"QA review"}]}};
   else if(b.op==="office.search")data={result:caseRows.filter(c=>c.id!==b.exclude&&c.title.toLowerCase().includes(b.term.toLowerCase()))};
   else if(b.op==="office.resource"){
     const p=b.payload;
     if(b.action==="file.add")fileRows.push({id:p.id,case_id:p.caseId,name:p.name,mime:p.mime,base64:p.base64,bytes:Buffer.from(p.base64,"base64").length});
     if(b.action==="google.add")linkRows.push({id:p.id,case_id:p.caseId,title:p.title,url:p.url});
     if(b.action==="google.remove")linkRows=linkRows.filter(x=>x.id!==p.id);
     data={result:{id:p.id}};
   }
   else if(b.op==="office.workflow"&&b.action==="read")data={result:{current:null,versions:[],history:[],canApprove:true,canDefine:true}};
       else if(b.op==="invitation.list")data={result:[]};
   else if(b.op==="office.upload.begin"){
     if(!uploadRows.has(b.id))uploadRows.set(b.id,{...b,parts:new Map()});
     const upload=uploadRows.get(b.id);
     data={result:{id:b.id,state:fileRows.some(f=>f.id===b.id)?"complete":"uploading",chunkSize:1048576,size:upload.size,received:[...upload.parts.keys()]}};
   }
   else if(b.op==="office.upload.part"){
     uploadRows.get(b.id).parts.set(b.index,Buffer.from(b.base64,"base64"));
     data={result:{id:b.id,index:b.index,received:true}};
   }
   else if(b.op==="office.upload.complete"){
     const upload=uploadRows.get(b.id),bytes=Buffer.concat([...upload.parts.entries()].sort((a,b)=>a[0]-b[0]).map(([,part])=>part));
     assert.equal(bytes.length,upload.size);assert.equal(digest(bytes),upload.sha256);
     if(!fileRows.some(f=>f.id===b.id))fileRows.push({id:b.id,case_id:upload.caseId,name:upload.name,mime:upload.mime,bytes:bytes.length,sha256:upload.sha256,transfer:"chunks"});
     data={result:{id:b.id,state:"complete"}};
   }
   else if(b.op==="office.upload.cancel"){uploadRows.delete(b.id);data={result:{id:b.id,state:"cancelled"}};}
   else if(b.op==="office.file")data={result:fileDescriptor(fileRows.find(f=>f.id===b.id))};
   else if(b.op==="document"){const rel=releaseRows.find(x=>x.id===b.id&&!x.revoked_at);data={result:rel?fileDescriptor(fileRows.find(f=>f.id===rel.fileId)):null};}
   else if(["office.file.part","document.part"].includes(b.op)){
     const fileId=b.op==="office.file.part"?b.id:releaseRows.find(x=>x.id===b.id&&!x.revoked_at)?.fileId;
     const part=uploadRows.get(fileId)?.parts.get(b.index);
     data={result:part?{index:b.index,base64:part.toString("base64"),sha256:digest(part),bytes:part.length}:null};
   }
   else if(b.op==="office.action"){
     const a=b.action,p=b.payload;
     if(a==="case.create")caseRows.push({id:p.id,recipient_id:p.recipient,file_ref:p.reference,title:p.title,category:p.category,parties:p.parties,summary:p.summary,stage:"pending_conflict"});
     if(a==="case.transition"){const c=caseRows.find(c=>c.id===p.caseId);c.stage=p.stage;if(p.stage==="conflict_cleared")c.conflict_reason=p.reason;else c.engagement_reason=p.reason;}
     if(a==="work.create")workRows.push({id:p.id,case_id:p.caseId,kind:p.kind,label:p.label,due:p.due,source:p.source,state:p.kind==="task"?"open":"proposed"});
     if(a==="work.transition")workRows.find(w=>w.id===p.id).state=p.state;
     if(a==="entry.add")entryRows.push({id:p.id,case_id:p.caseId,kind:p.kind,title:p.title,body:p.body});
     data={result:{ok:true}};
   }
   else if(b.op==="author")data={result:{recipients:[{id:reviewId,name:"QA review"}],releases:releaseRows}};
   else if(b.op==="publish"){releaseRows.push({id:b.requestId,kind:b.kind,fileId:b.fileId,title:b.title,body:b.body,matterLabel:caseRows.find(c=>c.id===b.caseId)?.title,approved_at:"2026-12-08T00:00:00Z"});data={ok:true,id:b.requestId};}
   else if(b.op==="client")data={result:releaseRows.filter(x=>!x.revoked_at).map(x=>({...x,created_at:x.approved_at}))};
   else if(b.op==="revoke"){releaseRows.find(x=>x.id===b.id).revoked_at="2026-12-08T00:01:00Z";data={ok:true};}
   else if(b.op==="auth.logout"){authenticated=false;}
   await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(data)});
 });
 await securePage.goto(origin+"/portal.html#client");
 await securePage.getByRole("heading",{name:"Sign in",exact:true}).waitFor();
 await securePage.getByLabel("Email address").fill("review@example.test");
 await securePage.getByLabel("Password",{exact:true}).fill("synthetic-test-password");
 await securePage.getByRole("button",{name:"Sign in",exact:true}).click();
 await securePage.getByRole("heading",{name:"Your matter updates"}).waitFor();
 assert.equal(await securePage.locator("#mfa-form").count(),0);
 await securePage.getByRole("button",{name:"Open navigation",exact:true}).click();
 await securePage.locator("#practice-nav").getByText(mockAccount.email,{exact:true}).waitFor();
 await securePage.locator("#practice-nav").getByText(mockAccount.name,{exact:true}).waitFor();
 await capture(securePage,"mobile-authenticated-account-menu");
 await securePage.keyboard.press("Escape");
 await securePage.locator("#practice-nav").waitFor({state:"hidden"});
 const goPractice=async name=>{
   const direct=securePage.getByRole("link",{name:name==="Attorney desk"?"Desk":name,exact:true}).filter({visible:true}).first();
   if(await direct.isVisible()){await direct.click();return;}
   // Clients switch context deliberately before opening internal practice destinations.
   const switcher=securePage.locator("#workspace-switch");
   if(await switcher.isVisible()&&await switcher.getAttribute("href")==="#office"){
     await switcher.click();
     await securePage.getByRole("heading",{name:"Your desk",exact:true}).waitFor();
     if(name==="Attorney desk")return;
     if(await direct.isVisible()){await direct.click();return;}
   }
   const more=securePage.getByRole("button",{name:"More navigation",exact:true});
   const trigger=await more.isVisible()?more:securePage.getByRole("button",{name:"Open navigation",exact:true});
   if(await trigger.isVisible()&&await trigger.getAttribute("aria-expanded")!=="true")await trigger.click();
   await securePage.locator("#practice-nav").getByRole("link",{name,exact:true}).click();
 };
 await goPractice("Attorney desk");
 await securePage.getByRole("heading",{name:"Your desk",exact:true}).waitFor();
 await securePage.getByRole("heading",{name:"Start with an inquiry.",exact:true}).waitFor();
 assert.equal(await securePage.locator(".desk-empty").count(),1,"An empty desk should have one purposeful first-use state");
 assert.equal(await securePage.getByRole("button",{name:"New inquiry",exact:true}).count(),1,"The desk should have one primary inquiry action");
 await widthCheck(securePage,"empty authenticated desk","mobile");
 await capture(securePage,"mobile-authenticated-desk-empty");
 await securePage.setViewportSize({width:320,height:740});
 await widthCheck(securePage,"empty authenticated desk","small-phone");
 const inquiryPosition=await securePage.getByRole("button",{name:"New inquiry",exact:true}).boundingBox();
 assert.ok(inquiryPosition&&inquiryPosition.y+inquiryPosition.height<740,"First inquiry action should be reachable in the first small-phone viewport");
 await capture(securePage,"small-phone-authenticated-desk-empty");
 await securePage.setViewportSize({width:390,height:844});
 const more=securePage.getByRole("button",{name:"More navigation",exact:true});
 await more.click();
 await securePage.locator("#practice-nav[open]").waitFor();
 await widthCheck(securePage,"practice More sheet","mobile");
 await capture(securePage,"mobile-practice-more");
 await securePage.keyboard.press("Escape");
 await securePage.locator("#practice-nav").waitFor({state:"hidden"});
 assert.equal(await more.getAttribute("aria-expanded"),"false");
 assert.equal(await securePage.evaluate(()=>document.activeElement?.id),"practice-more","Escape must restore focus to the More button");
 for(const [destination,expected] of [["Intake","No inquiries awaiting review."],["Matters","No active matters in this view."],["Docket","No open docket items in this view."]]){
   await goPractice(destination);
   await securePage.getByRole("heading",{name:expected,exact:true}).waitFor();
   await widthCheck(securePage,"empty "+destination,"mobile");
   await capture(securePage,"mobile-empty-"+destination.toLowerCase());
 }
 stage="authenticated navigation ignores a superseded request failure (mock transport)";
 let signalDelayedStart,releaseDelayedFailure;
 const delayedStarted=new Promise(resolve=>{signalDelayedStart=resolve;});
 const delayedRelease=new Promise(resolve=>{releaseDelayedFailure=resolve;});
 delayedOfficeFailure={started:signalDelayedStart,release:delayedRelease};
 await goPractice("Matters");
 await delayedStarted;
 const delayedResponse=securePage.waitForResponse(response=>response.url().endsWith("/api/client-portal")&&response.status()===503);
 try{
   const destinationResponse=securePage.waitForResponse(response=>response.url().endsWith("/api/client-portal")&&response.status()===200&&response.request().postDataJSON()?.op==="office");
   await goPractice("Docket");
   await (await destinationResponse).finished();
   await securePage.getByRole("heading",{name:"No open docket items in this view.",exact:true}).waitFor();
   await securePage.waitForFunction(()=>location.hash==="#docket"&&document.activeElement?.id==="portal-main");
 }finally{releaseDelayedFailure();}
 await (await delayedResponse).finished();
 await securePage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(new URL(securePage.url()).hash,"#docket");
 assert.equal(await securePage.getByRole("heading",{name:"No open docket items in this view.",exact:true}).isVisible(),true,"An older failed request must not replace the successfully loaded destination");
 assert.equal(await securePage.getByText("Superseded matters request failed.",{exact:true}).count(),0);
 assert.equal(await securePage.evaluate(()=>document.activeElement?.id),"portal-main","A stale rejection must preserve the active route’s focus");
 receipts.push({flow:"delayed mocked 503 from superseded Matters request preserves loaded Docket, route and focus",passed:true});
 stage="independent authenticated portal UI";
 await goPractice("Attorney desk");
 await securePage.getByRole("heading",{name:"Your desk",exact:true}).waitFor();
 officeFailure=true;
 await securePage.getByRole("button",{name:"Refresh records",exact:true}).click();
 await securePage.getByText("Records are temporarily unavailable.",{exact:true}).waitFor();
 assert.equal(await securePage.locator(".desk-empty").count(),0,"An API failure must not appear as an empty desk");
 await securePage.getByRole("button",{name:"Retry",exact:true}).click();
 await securePage.getByRole("heading",{name:"Start with an inquiry.",exact:true}).waitFor();
 await securePage.getByRole("button",{name:"New inquiry"}).click();
 const od=securePage.locator("#office-dialog");
 await od.getByLabel("File reference").fill("QA-001");
 await od.getByLabel("Matter title").fill("QA estate matter");
 await od.getByLabel("Category",{exact:true}).fill("Estate");
 await od.getByLabel("Parties involved").fill("Fictional test parties");
 await od.getByLabel("Initial facts").fill("Internal facts — not released");
 await od.getByLabel("Authorized recipient").selectOption(reviewId);
 await od.getByRole("button",{name:"Save inquiry"}).click();
 await securePage.getByRole("button",{name:"Review conflict",exact:true}).waitFor();
 await widthCheck(securePage,"first inquiry on authenticated desk","mobile");
 await capture(securePage,"mobile-authenticated-desk-first-record");
 await securePage.setViewportSize({width:320,height:740});
 await widthCheck(securePage,"first inquiry on authenticated desk","small-phone");
 await capture(securePage,"small-phone-authenticated-desk-first-record");
 const firstRecordAction=await securePage.getByRole("button",{name:"Review conflict",exact:true}).boundingBox();
 assert.ok(firstRecordAction&&firstRecordAction.y+firstRecordAction.height<740,"The first inquiry’s review action should fit in the small-phone viewport");
 await securePage.setViewportSize({width:390,height:844});
 await securePage.getByRole("button",{name:"Review conflict",exact:true}).click();
 await od.getByRole("heading",{name:"Conflict decision",exact:true}).waitFor();
 await od.getByLabel("Decision",{exact:true}).selectOption("conflict_cleared");
 await od.getByLabel("Decision rationale").fill("Reviewed parties.");
 await od.getByRole("button",{name:"Record decision"}).click();
 await securePage.getByRole("button",{name:"Review engagement",exact:true}).click();
 await od.getByRole("heading",{name:"Engagement decision",exact:true}).waitFor();
 await od.getByLabel("Decision",{exact:true}).selectOption("engaged");
 await od.getByLabel("Decision rationale").fill("Engagement approved.");
 await od.getByRole("button",{name:"Record decision"}).click();
 await securePage.getByRole("link",{name:"QA estate matter",exact:true}).click();
 await securePage.getByRole("heading",{name:"QA estate matter",exact:true,level:1}).waitFor();
 await securePage.getByRole("button",{name:"Add work",exact:true}).click();
 await od.getByLabel("Work type").selectOption("deadline");
 await od.getByLabel("Work item").fill("Check filing deadline");
 await od.getByLabel("Due or scheduled date").fill("2030-06-01");
 await od.getByLabel("Source / instructions").fill("Fictional written order");
 await od.getByRole("button",{name:"Save work"}).click();
 await securePage.getByRole("button",{name:"Confirm date",exact:true}).click();
 await od.getByLabel("Verification rationale").fill("Reviewed original order.");
 await od.getByRole("button",{name:"Confirm date",exact:true}).click();
 await securePage.getByText("Confirmed",{exact:true}).waitFor();
 await securePage.reload();
 await securePage.getByRole("heading",{name:"QA estate matter",exact:true,level:1}).waitFor();
 await securePage.getByText("Check filing deadline",{exact:true}).waitFor();
 await widthCheck(securePage,"persistent matter","mobile");
 await capture(securePage,"mobile-persistent-office");
 await goPractice("Attorney desk");
 await securePage.getByRole("heading",{name:"Your desk",exact:true}).waitFor();
 await securePage.getByRole("heading",{name:"Check filing deadline",exact:true}).waitFor();
 assert.equal(await securePage.locator(".desk-empty").count(),0,"An active matter and confirmed work must populate the desk");
 await widthCheck(securePage,"populated authenticated desk","mobile");
 await capture(securePage,"mobile-authenticated-desk-populated");
 await securePage.screenshot({path:output+"/mobile-authenticated-desk-populated-full.png",fullPage:true,animations:"disabled"});
 await securePage.setViewportSize({width:1440,height:900});
 await securePage.locator("#practice-nav[open]").waitFor();
 await widthCheck(securePage,"populated authenticated desk","desktop");
 await capture(securePage,"desktop-authenticated-desk-populated");
 await securePage.setViewportSize({width:390,height:844});
 await securePage.locator("#practice-nav").waitFor({state:"hidden"});
 await securePage.getByRole("link",{name:"QA estate matter",exact:true}).first().click();
 await securePage.getByRole("heading",{name:"QA estate matter",exact:true,level:1}).waitFor();
 const originalTitle=caseRows[0].title;
 caseRows[0].title="M".repeat(140);
 await securePage.setViewportSize({width:320,height:740});
 await securePage.reload();
 await securePage.getByRole("heading",{name:caseRows[0].title,exact:true,level:1}).waitFor();
 await widthCheck(securePage,"long matter title","small-phone");
 caseRows[0].title=originalTitle;
 await securePage.setViewportSize({width:390,height:844});
 await securePage.reload();
 await securePage.getByRole("heading",{name:originalTitle,exact:true,level:1}).waitFor();
 await securePage.getByRole("button",{name:"Upload document",exact:true}).click();
 await od.getByLabel("Document file").setInputFiles({name:"review-order.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%EOF\n")});
 await od.getByRole("button",{name:"Save document",exact:true}).click();
 await securePage.getByRole("heading",{name:"review-order.pdf",exact:true}).waitFor();
 await securePage.getByRole("button",{name:"Add Google reference",exact:true}).click();
 await od.getByLabel("Reference title").fill("Private Google draft");
 await od.getByLabel("Google file or folder URL").fill("https://docs.google.com/document/d/abcdefghijk/edit");
 await od.getByRole("button",{name:"Save Google reference",exact:true}).click();
 await securePage.getByRole("heading",{name:"Private Google draft",exact:true}).waitFor();
 await securePage.reload();
 await securePage.getByRole("heading",{name:"review-order.pdf",exact:true}).waitFor();
 await securePage.getByRole("heading",{name:"Private Google draft",exact:true}).waitFor();
 await goPractice("Documents");
 await securePage.getByRole("heading",{name:"Documents & notes",exact:true,level:1}).waitFor();
 const documentRow=securePage.getByRole("heading",{name:"review-order.pdf",exact:true});
 await documentRow.waitFor();
 await documentRow.scrollIntoViewIfNeeded();
 const documentPosition=await documentRow.boundingBox();
 assert.ok(documentPosition&&documentPosition.y>=0&&documentPosition.y+documentPosition.height<=844,"The document-register capture must show its uploaded document row");
 await widthCheck(securePage,"document register","mobile");
 await capture(securePage,"mobile-document-register");
 await securePage.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
 await goPractice("Google links");
 await securePage.waitForFunction(()=>window.scrollY===0&&document.activeElement?.id==="portal-main");
 const skipRoute=await securePage.evaluate(()=>location.hash);
 await securePage.locator(".skip").focus();
 await securePage.locator(".skip").click();
 assert.equal(await securePage.evaluate(()=>location.hash),skipRoute,"Skip to content must not switch workspaces");
 await securePage.getByRole("heading",{name:"Google links",exact:true,level:1}).waitFor();
 await securePage.getByRole("heading",{name:"Private Google draft",exact:true}).waitFor();
 await securePage.getByText("Saved links open in Google with their existing sharing permissions. Files, email and calendars are not synced here.",{exact:true}).waitFor();
 assert.equal(await securePage.locator(".office-tabs").count(),0);
 const bar=await securePage.locator(".portal-top").boundingBox();
 assert.ok(bar&&bar.height<=64,"Mobile app bar exceeds 64px");
 const fileHeading=await securePage.getByRole("heading",{name:"Matter links",exact:true}).boundingBox();
 assert.ok(fileHeading&&fileHeading.y<360,"Matter links must be near the top");
 await widthCheck(securePage,"Google links","mobile");
 await capture(securePage,"mobile-workspace-compact");
 await more.click();
 await securePage.locator("#practice-nav[open]").waitFor();
 await capture(securePage,"mobile-practice-menu");
 await securePage.keyboard.press("Escape");
 await securePage.locator("#practice-nav").waitFor({state:"hidden"});
 assert.equal(await more.getAttribute("aria-expanded"),"false");
 await securePage.setViewportSize({width:1440,height:900});
 await securePage.locator("#practice-nav[open]").waitFor();
 await widthCheck(securePage,"desktop practice navigation","desktop");
 await capture(securePage,"desktop-workspace-compact");
 await securePage.setViewportSize({width:390,height:844});
 await securePage.locator("#practice-nav").waitFor({state:"hidden"});
 await goPractice("Manage releases");
 await securePage.getByLabel("Engaged matter").selectOption(caseRows[0].id);
 await securePage.getByLabel("Title",{exact:true}).fill("QA persistent release");
 await securePage.getByLabel("Message",{exact:true}).fill("Only approved content.");
 await securePage.getByLabel(/I have reviewed/).check();
 await securePage.getByRole("button",{name:"Publish approved release"}).click();
 await securePage.getByRole("heading",{name:"QA persistent release",exact:true}).waitFor();
 await goPractice("Client portal");
 await securePage.getByRole("heading",{name:"QA persistent release",exact:true}).waitFor();
 await securePage.getByRole("button",{name:/^Documents/}).click();
 await securePage.getByRole("heading",{name:"No documents have been released.",exact:true}).waitFor();
 assert.equal(await securePage.getByRole("heading",{name:"QA persistent release",exact:true}).count(),0);
 await securePage.getByRole("button",{name:/^Updates/}).click();
 await securePage.getByRole("heading",{name:"QA persistent release",exact:true}).waitFor();
 await securePage.getByRole("button",{name:/^All records/}).click();
 assert.doesNotMatch(await securePage.locator("body").innerText(),/Internal facts — not released|Reviewed parties|Fictional written order/);
 await securePage.reload();
 await securePage.getByRole("heading",{name:"QA persistent release",exact:true}).waitFor();
 await widthCheck(securePage,"authenticated portal","mobile");
 await capture(securePage,"mobile-authenticated-client");
 await goPractice("Manage releases");
 securePage.once("dialog",d=>d.accept());
 await securePage.getByRole("button",{name:"Revoke",exact:true}).click();
 await securePage.getByText("Revoked",{exact:true}).waitFor();
 await goPractice("Client portal");
 await securePage.getByRole("heading",{name:"No updates shared yet.",exact:true}).waitFor();
 await goPractice("Manage releases");
 await securePage.getByLabel("Engaged matter").selectOption(caseRows[0].id);
 await securePage.getByLabel("Release type").selectOption("file");
 await securePage.getByLabel("Approved uploaded document").selectOption(fileRows[0].id);
 await securePage.getByLabel("Title",{exact:true}).fill("Approved order");
 await securePage.getByLabel("Message",{exact:true}).fill("Counsel-approved document");
 await securePage.getByLabel(/I have reviewed/).check();
 await securePage.getByRole("button",{name:"Publish approved release"}).click();
 await securePage.getByRole("heading",{name:"Approved order",exact:true}).waitFor();
 await goPractice("Client portal");
 await securePage.getByRole("heading",{name:"Approved order",exact:true}).waitFor();
 assert.doesNotMatch(await securePage.locator("body").innerText(),/Private Google draft|abcdefghijk|Internal facts/);
 const downloadEvent=securePage.waitForEvent("download");
 await securePage.getByRole("button",{name:"Download document",exact:true}).click();
 const downloaded=await downloadEvent;
 assert.equal(downloaded.suggestedFilename(),"review-order.pdf");
 await goPractice("Manage releases");
 const order=securePage.locator(".managed-row").filter({hasText:"Approved order"});
 securePage.once("dialog",d=>d.accept());
 await order.getByRole("button",{name:"Revoke",exact:true}).click();
 await order.getByText("Revoked",{exact:true}).waitFor();
 await goPractice("Client portal");
 await securePage.getByRole("heading",{name:"No updates shared yet.",exact:true}).waitFor();
 stage="authenticated identity, workspace selection and role isolation (mock transport)";
 mockMemberships=[
   {scope:"live",role:"attorney",name:"QA live attorney",client_access:true},
   {scope:"review",role:"review_operator",name:mockAccount.name,client_access:false},
 ];
 const openAccountMenu=async()=>{
   const nav=securePage.locator("#practice-nav");
   if(!await nav.evaluate(node=>node.open)){
     const more=securePage.getByRole("button",{name:"More navigation",exact:true});
     await (await more.isVisible()?more:securePage.getByRole("button",{name:"Open navigation",exact:true})).click();
   }
   await nav.waitFor({state:"visible"});
 };
 const chooseWorkspace=async value=>{
   await openAccountMenu();
   await securePage.getByRole("combobox",{name:"Workspace",exact:true}).selectOption(value);
   await securePage.locator("#practice-nav").waitFor({state:"hidden"});
 };
 await securePage.setViewportSize({width:320,height:740});
 await securePage.goto(origin+"/portal.html?scope=live#office");
 await securePage.getByRole("link",{name:"QA live matter",exact:true}).waitFor();
 assert.doesNotMatch(await securePage.locator("#portal-content").innerText(),/QA estate matter|Check filing deadline/);
 await openAccountMenu();
 assert.equal(await securePage.locator("#account-email").textContent(),mockAccount.email);
 assert.equal(await securePage.locator("#account-name").textContent(),mockAccount.name,"The provider account name remains consistent when switching practice scope");
 assert.equal(await securePage.locator("#account-access").textContent(),"Attorney and client access");
 const workspaceSelector=securePage.getByRole("combobox",{name:"Workspace",exact:true});
 assert.equal(await workspaceSelector.inputValue(),"live");
 assert.deepEqual(await workspaceSelector.locator("option").allTextContents(),["Live practice","Review workspace"]);
 await widthCheck(securePage,"live account sheet","small-phone");
 await capture(securePage,"small-phone-live-account-menu");
 await securePage.keyboard.press("Escape");
 await securePage.locator("#practice-nav").waitFor({state:"hidden"});
 assert.equal(await securePage.evaluate(()=>document.activeElement?.id),"practice-more");
 // Exercise the native selector with the keyboard, including arrival and route focus.
 await securePage.keyboard.press("Enter");
 await securePage.locator("#practice-nav[open]").waitFor();
 assert.equal(await securePage.evaluate(()=>document.activeElement?.id),"practice-nav-close");
 await securePage.keyboard.press("Tab");
 assert.equal(await securePage.evaluate(()=>document.activeElement?.id),"workspace-scope");
 await securePage.keyboard.press("ArrowDown");
 await securePage.getByRole("link",{name:"QA estate matter",exact:true}).first().waitFor();
 await securePage.waitForFunction(()=>document.activeElement?.id==="portal-main");
 assert.equal(new URL(securePage.url()).searchParams.get("scope"),"review");
 assert.doesNotMatch(await securePage.locator("#portal-content").innerText(),/QA live matter|Private live-scope facts/);
 await openAccountMenu();
 assert.equal(await securePage.locator("#account-email").textContent(),mockAccount.email);
 assert.equal(await securePage.locator("#account-name").textContent(),mockAccount.name);
 assert.equal(await workspaceSelector.inputValue(),"review");
 await widthCheck(securePage,"review account sheet","small-phone");
 await capture(securePage,"small-phone-review-account-menu");
 await securePage.keyboard.press("Escape");
 await securePage.getByRole("link",{name:"QA estate matter",exact:true}).first().click();
 await securePage.getByRole("heading",{name:"QA estate matter",level:1,exact:true}).waitFor();
 await securePage.reload();
 await securePage.getByRole("heading",{name:"QA estate matter",level:1,exact:true}).waitFor();
 assert.equal(new URL(securePage.url()).searchParams.get("scope"),"review","Reload must preserve the selected workspace");
 liveReadFailure=true;
 await chooseWorkspace("live");
 await securePage.getByText("Live records are temporarily unavailable.",{exact:true}).waitFor();
 assert.equal(new URL(securePage.url()).hash,"#matters","Switching workspaces must discard the previous matter identifier");
 assert.doesNotMatch(await securePage.locator("#portal-content").innerText(),/QA estate matter|Internal facts|QA live matter/);
 assert.equal(await securePage.locator(".office-row").count(),0,"A failed scope load must not retain records from the previous workspace");
 await securePage.waitForFunction(()=>!document.getElementById("workspace-scope").disabled);
 await securePage.getByRole("button",{name:"Retry",exact:true}).click();
 await securePage.getByRole("link",{name:"QA live matter",exact:true}).waitFor();
 assert.doesNotMatch(await securePage.locator("#portal-content").innerText(),/QA estate matter|Internal facts/);
 await goPractice("Attorney desk");
 await securePage.getByRole("link",{name:"QA live matter",exact:true}).waitFor();
 await goPractice("Client portal");
 await securePage.getByRole("heading",{name:"QA live client matter",exact:true}).waitFor();
 assert.equal(await securePage.getByRole("heading",{name:"Attorney update",exact:true}).count(),0);
 assert.equal(await securePage.locator(".release-marker").filter({hasText:/^Attorney update$/}).count(),1,"A generic release title should appear once as its type marker");
 assert.doesNotMatch(await securePage.locator("#portal-content").innerText(),/Private live-scope facts|Internal facts|QA estate matter/);
 await widthCheck(securePage,"live client release","small-phone");
 await capture(securePage,"small-phone-live-client-release");
 await securePage.setViewportSize({width:390,height:844});
 await capture(securePage,"mobile-live-client-release");
 await chooseWorkspace("review");
 await securePage.getByRole("heading",{name:"No updates shared yet.",exact:true}).waitFor();
 assert.doesNotMatch(await securePage.locator("#portal-content").innerText(),/QA live client matter|Only live-scope approved content/);
 await securePage.reload();
 await securePage.getByRole("heading",{name:"No updates shared yet.",exact:true}).waitFor();
 assert.equal(new URL(securePage.url()).searchParams.get("scope"),"review");
 // This same principal loses the explicit capability: URL fields cannot restore it.
 mockMemberships=[{scope:"live",role:"attorney",name:"QA live attorney",client_access:false}];
 const attorneyTraceStart=portalRequests.length;
 assert.equal(new URL(securePage.url()).hash,"#client");
 // Reload the unchanged URL to fetch the changed server membership; a fragment navigation does not.
 await securePage.reload();
 await securePage.getByRole("link",{name:"QA live matter",exact:true}).waitFor();
 assert.equal(new URL(securePage.url()).hash,"#office");
 assert.equal(await securePage.locator("#workspace-switch").isVisible(),false);
 assert.equal(await securePage.locator("#practice-client-group").evaluate(node=>node.hidden),true);
 assert.equal(await securePage.locator("#account-scope").evaluate(node=>node.hidden),true);
 assert.equal(await securePage.locator("#account-access").textContent(),"Attorney access");
 const attorneyRequests=portalRequests.slice(attorneyTraceStart).filter(x=>x.scope);
 assert.ok(portalRequests.slice(attorneyTraceStart).some(x=>x.op==="state"),"The changed membership fixture must be read from a fresh state response");
 assert.ok(attorneyRequests.length>0&&attorneyRequests.every(x=>x.scope==="live"));
 assert.ok(attorneyRequests.every(x=>!["client","document"].includes(x.op)),"An attorney without the server capability must never request the client projection");
 mockMemberships=[{scope:"live",role:"client",name:"QA client",client_access:false}];
 const clientTraceStart=portalRequests.length;
 await securePage.goto(origin+"/portal.html?scope=live#office");
 await securePage.getByRole("heading",{name:"QA live client matter",exact:true}).waitFor();
 assert.equal(new URL(securePage.url()).hash,"#client");
 assert.equal(await securePage.locator("#practice-office-group").evaluate(node=>node.hidden),true);
 assert.equal(await securePage.locator("#mobile-practice-nav").isVisible(),false);
 assert.equal(await securePage.locator("#workspace-switch").isVisible(),false);
 assert.equal(await securePage.locator("#account-access").textContent(),"Client access");
 assert.ok(portalRequests.slice(clientTraceStart).every(x=>!x.op.startsWith("office")&&x.op!=="author"),"A client-only account must not request private office records");
 assert.doesNotMatch(await securePage.locator("#portal-content").innerText(),/Private live-scope facts|QA live matter/);
 await openAccountMenu();
 await securePage.getByRole("button",{name:"Sign out",exact:true}).click();
 await securePage.getByRole("heading",{name:"Sign in",exact:true}).waitFor();
 assert.equal(await securePage.locator("#account-email").textContent(),"");
 assert.equal(await securePage.locator("#account-name").textContent(),"");
 assert.equal(await securePage.getByRole("heading",{name:"QA live client matter",exact:true}).count(),0);
 receipts.push({flow:"mocked verified account identity, 320px account sheets, keyboard workspace selection and focus, scope reload persistence, failed-switch isolation, explicit live client capability and client-only office denial",passed:true});
 assert.equal(workerRequests,0,"Authenticated portal must never load PGlite");
 await secureContext.close();
 receipts.push({flow:"authenticated portal password-only sign-in, compact empty desk at 390px/320px, More focus restoration, empty routes, failed-load recovery, release, reload, revoke (mock transport); zero browser database worker requests",passed:true});
 receipts.push({flow:"mobile silent-worker and blocked-storage recovery",passed:true});
 assert.deepEqual(errors,[],"No browser console or page errors");
 console.log("Calibugan browser acceptance passed on desktop, iPad, and iPhone sizes, including the sample legal release workflow.");
} catch(e) {
 await current?.screenshot({path:output+"/failure.png",animations:"disabled"}).catch(()=>{});
 console.error("Calibugan browser acceptance stage:",stage);
 if(current)console.error("Visible state:",await current.evaluate(()=>({hash:location.hash,h1:[...document.querySelectorAll("h1")].filter(e=>e.getClientRects().length).map(e=>e.textContent),dialog:document.querySelector("dialog[open] h2")?.textContent,formStatus:document.querySelector("dialog[open] output")?.textContent})).catch(()=>null));
 throw e;
} finally {
 await writeFile(output+"/acceptance.json",JSON.stringify({stage,checks:receipts,browserErrors:errors},null,2)+"\n");
 await browser.close();
}
