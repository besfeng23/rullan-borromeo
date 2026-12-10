// Browser -> real portal service -> authenticated PostgreSQL RPCs. The identities
// and network transport are synthetic. Nothing leaves this loopback fixture.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { createPortalService } from "../app/portal-service.mjs";
import { createReviewFixture, sampleOrder } from "./review-fixture.mjs";

const { chromium, webkit } = await import(process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright");
const engine = process.env.CALIBUGAN_QA_BROWSER || "chromium";
assert.ok(["chromium", "webkit"].includes(engine));
const out = resolve(process.env.CALIBUGAN_QA_OUTPUT || "screenshots", "matter-review", engine);
await mkdir(out, { recursive: true });
const root = resolve("dist"), rules = JSON.parse(await readFile("vercel.json", "utf8")).headers;
const portalPolicy = rules.find(row => row.source === "/(portal|consultation).html").headers;
const types = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".woff2":"font/woff2", ".svg":"image/svg+xml" };
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = resolve(root, "." + decodeURIComponent(url.pathname));
    if (!path.startsWith(root + sep) || req.method !== "GET") throw Error();
    const headers = path.endsWith("/portal.html") ? portalPolicy : (rules.find(row => row.source === url.pathname)?.headers || []);
    const bytes = await readFile(path);
    res.writeHead(200, { "Content-Type":types[extname(path)] || "application/octet-stream", "Cache-Control":"no-store", ...Object.fromEntries(headers.map(h=>[h.key,h.value])) });
    res.end(bytes);
  } catch { res.writeHead(404); res.end(); }
});
const fixture = await createReviewFixture();
const { owner, client, other, caseId, workId, taskId, draftId, fileId, passage, as, pg, scope } = fixture;
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin = "http://127.0.0.1:" + server.address().port, endpoint=origin+"/api/client-portal";
const cfg={origin, authUrl:"https://fixture.invalid",authKey:"synthetic-only",matterReview:true};
const request=new Request(endpoint,{method:"POST"});
const errors=[], captures=[], calls=[];
let browser;
function service(actor) {
  const email = (actor===owner?"owner":actor===client?"client":"other")+"@example.test";
  const auth={ identify:async()=>({actor,email,access:actor,aal:"aal2",factors:[{id:actor,factor_type:"totp",status:"verified"}]}) };
  const provider=async(url,opts)=>{
    const prefix=cfg.authUrl+"/rest/v1/rpc/";
    assert.ok(url.startsWith(prefix));
    assert.equal(opts.headers.Authorization, "Bearer "+actor);
    const name=url.slice(prefix.length), args=JSON.parse(opts.body||"{}");
    assert.match(name,/^calibugan_portal_[a-z_]+$/);
    const names=Object.keys(args);
    assert.ok(names.every(key=>key==="chunk_base64"||/^[a-z_]+$/.test(key)));
    // Mirror PostgREST named arguments without accepting raw SQL from the browser.
    const bindings=names.map((key,i)=>'"'+key+'" => $'+(i+1)).join(",");
    try {
      const data=await as(actor,`SELECT public.${name}(${bindings})`,Object.values(args));
      return {ok:true,status:200,data};
    } catch (error) {
      if(!["42501","23505","40001","22023"].includes(error.code))errors.push([name,error.code,error.message]);
      return {ok:false,status:error.code==="42501"?403:400,data:{code:error.code}};
    }
  };
  const {api}=createPortalService(cfg,{auth,provider});
  return body=>api(request,{scope,...body});
}
const ownerApi=service(owner), clientApi=service(client), otherApi=service(other);
const detail=async()=> (await ownerApi({op:"office.review",action:"detail",payload:{caseId}})).result;
const clientRecords=async()=> (await clientApi({op:"client"})).result;
const message="The hearing has moved to 28 January 2027. Please keep the morning available.";
const correction="The hearing is now set for January 28, 2027. Counsel has checked the order.";
const privateTask="Confirm witness availability before the revised hearing.";
const reason="Compared the signed order with the previous docket entry.";
const nameField=(form,name)=>form.locator('[name="'+name+'"]');
async function contextFor(actor,width,hash) {
  const context=await browser.newContext({viewport:{width,height:width>800?1000:844},serviceWorkers:"block"});
  const api=service(actor), state={interrupt:false};
  await context.route("**/*",async route=>{
    const request=route.request();
    if(new URL(request.url()).origin !== origin){errors.push("External browser request");return route.abort();}
    if(request.url()!==endpoint)return route.continue();
    const body=request.postDataJSON();
    if (state.interrupt && body.op==="office.review") return route.abort("internetdisconnected");
    let status=200,json;
    try {json=await api(body);}
    catch(error) {
      if (!error.status)errors.push(error.message);
      status=error.status||500;json={error:error.message,code:error.publicCode};
    }
    calls.push([body.op,body.action,status]);
    await route.fulfill({status,json,headers:{"Cache-Control":"private, no-store"}});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(origin+"/portal.html#"+hash);
  return {context,page,state};
}
async function capture(page,label) {
  const viewport=page.viewportSize(), {width}=viewport;
  const {extent,height}=await page.evaluate(async()=>{
    await document.fonts.ready;
    document.activeElement?.blur();
    window.scrollTo({top:0,behavior:"instant"});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return {extent:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight};
  });
  assert.ok(extent<=width+1,`${label} content exceeds ${width}px (${extent}px).`);
  // Check and interact at the device size. Expand only for the full-page capture
  // so fixed navigation doesn't get stitched across content partway down the file.
  try {
    if (height>viewport.height) await page.setViewportSize({width,height});
    await page.screenshot({path:resolve(out,label+"-"+width+".png"),fullPage:true,animations:"disabled"});
  } finally {
    if (height>viewport.height) await page.setViewportSize(viewport);
  }
  captures.push([label,width,extent]);
}
async function submit(page,button,op,action) {
  const match=page.waitForResponse(r=>{
    if(r.url()!==endpoint||r.request().method()!=="POST")return false;
    const b=r.request().postDataJSON();return b.op===op && b.action===action;
  });
  const [response]=await Promise.all([match,button.click()]);
  const data=await response.json();
  assert.equal(response.status(),200,JSON.stringify({op,action,data,errors}));
  return data;
}
let stage="initialization", current;
try {
  // A day-one release exists before the new order arrives.
  await ownerApi({op:"publish",caseId,kind:"milestone",workId,recipient:client,confirmed:true,requestId:randomUUID(),title:"Original hearing schedule",body:"Hearing on January 14, 2027."});
  assert.equal((await clientRecords())[0].date,"2027-01-14");
  for (const api of [clientApi,otherApi]) {
    await assert.rejects(api({op:"office.review",action:"detail",payload:{caseId}}),e=>e.status===403);
  }
  const {result: grant}=await ownerApi({op:"office.team",action:"grant",payload:{caseId,requestId:randomUUID(),email:"other@example.test",role:"associate",confirmed:true}});
  assert.equal(grant.memberId,other);
  browser=await ({chromium,webkit}[engine]).launch({headless:true,...(engine==="chromium"&&process.env.CALIBUGAN_CHROMIUM?{executablePath:process.env.CALIBUGAN_CHROMIUM}:{})});
  stage="new order";
  const desk=await contextFor(owner,1440,"decisions/"+caseId+"/new");
  current=desk.page;
  const form=current.locator("#change-form");
  await form.waitFor();
  const upload=current.locator("#original-form");
  await current.locator("#rv-upload > summary").click();
  await nameField(upload,"original").setInputFiles({name:"Wrong.pdf",mimeType:"application/pdf",buffer:sampleOrder("An unrelated direction.")});
  await nameField(upload,"verified").check();
  await nameField(upload,"original").setInputFiles({name:"Duplicate.pdf",mimeType:"application/pdf",buffer:fixture.bytes});
  assert.equal(await nameField(upload,"verified").isChecked(),false,"A replacement file must be checked against its own matter");
  await nameField(upload,"verified").check();
  await upload.getByRole("button",{name:"Preserve original"}).click();
  await upload.getByText(/Already on file/).waitFor();
  assert.equal(await nameField(form,"fileId").inputValue(),fileId);
  assert.equal((await detail()).detail.files.length,1);
  assert.ok(await current.locator("#read-order").isDisabled(), "Legacy bytes without current scan proof must never be parsed");
  await current.locator("#rv-upload > summary").click();
  await nameField(form,"locator").fill("Page 1, second line");
  await nameField(form,"passage").fill(passage);
  await current.locator("#rv-analyze").click();
  assert.equal(await nameField(form,"workId").inputValue(),workId);
  assert.equal(await nameField(form,"newDate").inputValue(),"2027-01-28");
  await current.locator("#rv-effects").getByText("Notice of appearance").waitFor();
  await nameField(form,"summary").fill("Hearing reset to January 28, 2027.");
  await nameField(form,"verified").check();
  await capture(current,"new-order");
  stage="save proposal";
  const proposed=await submit(current,form.getByRole("button",{name:"Save for review"}),"office.review","propose");
  const eventId=proposed.result.id;
  const eventPath="decisions/"+caseId+"/"+eventId;
  await current.locator("#decision-form").waitFor();
  assert.equal(new URL(current.url()).hash,"#"+eventPath);
  const packet=await detail();
  assert.equal(packet.changes[0].status,"pending");
  assert.ok(packet.findings.some(row=>row.target===draftId && row.kind==="draft"));
  assert.ok(packet.findings.some(row=>row.target===taskId && row.kind==="task"));
  assert.equal((await clientRecords())[0].date,"2027-01-14");
  await capture(current,"pending");
  stage="mobile readback";
  const phone=await contextFor(owner,390,eventPath);
  current=phone.page;
  const decision=current.locator("#decision-form");
  await decision.waitFor();
  assert.equal(await nameField(decision,"newDate").inputValue(),"2027-01-28");
  await nameField(decision,"summary").fill(correction);
  await nameField(decision,"reason").fill(reason);
  await nameField(decision,"task").fill(privateTask);
  await nameField(decision,"assignee").selectOption(other);
  await nameField(decision,"verified").check();
  await capture(current,"confirm");
  stage="approve correction";
  const approval=await submit(current,decision.getByRole("button",{name:"Approve and assign"}),"office.review","decide");
  assert.equal(approval.result.status,"corrected");
  await decision.waitFor({state:"detached"});
  const updated=await detail();
  assert.equal(updated.changes[0].accepted_summary,correction);
  assert.equal(updated.changes[0].proposed_summary,"Hearing reset to January 28, 2027.");
  assert.equal(updated.detail.work.find(row=>row.id===workId).due,"2027-01-28");
  assert.equal(updated.detail.work.find(row=>row.id===workId).state,"confirmed");
  assert.ok(updated.findings.some(row=>row.target===draftId && !row.resolved_at));
  const team=(await ownerApi({op:"office.team",action:"detail",payload:{caseId}})).result;
  assert.ok(team.tasks.some(row=>row.id===approval.result.taskId&&!row.mine&&row.label===privateTask));
  assert.deepEqual(await clientRecords(),[]);
  stage="desktop readback";
  current=desk.page;
  await current.reload();
  await current.getByText("Notice of appearance",{exact:false}).first().waitFor();
  await current.getByText(correction,{exact:true}).waitFor();
  await capture(current,"approved");
  stage="follow-through";
  const sourceFinding=updated.findings.find(row=>row.target===draftId);
  const follow=current.locator('[data-finding="'+sourceFinding.id+'"]');
  await follow.locator("..").locator("summary").click();
  const revision="Counsel will attend the rescheduled hearing on 28 January 2027.";
  await nameField(follow,"replacement").fill(revision);
  await nameField(follow,"reason").fill("Updated the date in a new private draft.");
  await nameField(follow,"verified").check();
  await submit(current,follow.getByRole("button",{name:"Complete check"}),"office.review","resolve");
  await follow.waitFor({state:"detached"});
  const revised=await detail();
  const version=revised.findings.find(row=>row.id===sourceFinding.id);
  assert.ok(version.resolved_at && version.replacement);
  assert.equal(revised.detail.entries.find(row=>row.id===version.replacement)?.body,revision);
  assert.ok(revised.detail.entries.find(row=>row.id===draftId)?.body.includes("January 14, 2027"));
  assert.deepEqual(await clientRecords(),[]);
  stage="assigned work";
  const associate=await contextFor(other,390,"assignments");
  current=associate.page;
  await current.getByText(privateTask,{exact:true}).waitFor();
  const assignedText=await current.locator("body").innerText();
  for(const internal of [passage,correction,revision,reason])assert.ok(!assignedText.includes(internal));
  await assert.rejects(otherApi({op:"office.review",action:"detail",payload:{caseId}}),e=>e.status===403);
  await capture(current,"assigned");
  await submit(current,current.getByRole("button",{name:"Acknowledge",exact:true}),"office.team","acknowledge");
  await current.locator('[data-status="acknowledged"]').waitFor();
  await current.getByText("Report completion",{exact:true}).click();
  await current.locator('[name="report"]').fill("Confirmed availability for the new date.");
  await submit(current,current.getByRole("button",{name:"Submit for confirmation"}),"office.team","report");
  await current.locator('[data-status="reported"]').waitFor();
  await capture(current,"reported");
  const taskReceipt=(await ownerApi({op:"office.team",action:"detail",payload:{caseId}})).result;
  assert.equal(taskReceipt.tasks[0].state,"reported");
  await ownerApi({op:"office.team",action:"close",payload:{caseId,taskId:taskReceipt.tasks[0].id,version:taskReceipt.tasks[0].version,confirmed:true,requestId:randomUUID()}});
  assert.equal((await ownerApi({op:"office.team",action:"detail",payload:{caseId}})).result.tasks[0].state,"closed");
  await ownerApi({op:"office.team",action:"revoke",payload:{caseId,grantId:grant.grantId,confirmed:true,requestId:randomUUID()}});
  assert.deepEqual((await otherApi({op:"office.team",action:"list",payload:{}})).result.tasks,[]);
  await associate.context.close();
  stage="client before release";
  const recipient=await contextFor(client,390,"client");
  current=recipient.page;
  await current.getByText("No updates shared yet.",{exact:true}).waitFor();
  await capture(current,"withheld");
  stage="explicit release";
  current=desk.page;
  await current.getByText("Prepare a client update",{exact:true}).click();
  const release=current.locator("#rv-release");
  await release.waitFor();
  await nameField(release,"body").fill(message);
  await nameField(release,"verified").check();
  await submit(current,release.getByRole("button",{name:"Release to client portal"}),"office.review","publish");
  const shared=await clientRecords();
  assert.equal(shared.length,1);
  assert.equal(shared[0].date,"2027-01-28");
  assert.equal(shared[0].body,message);
  stage="client after release";
  current=recipient.page;
  await current.reload();
  await current.getByText(message,{exact:true}).waitFor();
  const clientText=await current.locator("body").innerText();
  for(const internal of [passage,privateTask,reason,correction,"Notice of appearance","January 14, 2027"]) {
    assert.ok(!JSON.stringify(shared).includes(internal) && !clientText.includes(internal),"Private or revoked material reached the client");
  }
  await capture(current,"released");
  stage="approved order citation";
  current=desk.page;
  await current.goto(origin+"/portal.html#preparation/"+caseId);
  const source=current.locator('[data-item="order:'+eventId+'"]');
  await source.waitFor();
  await source.locator("summary").click();
  assert.equal(await source.locator("blockquote").innerText(),passage);
  await source.locator("[data-cite]").click();
  const draft=current.locator("[data-draft]");
  const draftTitle="Preparation for the rescheduled hearing";
  await nameField(draft,"title").fill(draftTitle);
  await draft.locator("[data-brief]").click();
  assert.equal(await nameField(draft,"body").inputValue(),correction);
  await capture(current,"draft");
  await submit(current,draft.getByRole("button",{name:"Save private draft"}),"office.research","draft");
  const draftRecord=(await detail()).detail.entries.find(row=>row.title===draftTitle);
  assert.ok(draftRecord?.body.includes(correction) && draftRecord.body.includes("Page 1, second line") && draftRecord.body.includes(passage));
  assert.deepEqual(await clientRecords(),shared);
  stage="lost connection";
  current=phone.page;
  phone.state.interrupt=true;
  await current.goto(origin+"/portal.html#decisions");
  await current.getByText(/Records may be incomplete/i).waitFor();
  assert.ok(!(await current.locator("body").innerText()).includes(passage));
  await capture(current,"interrupted");
  phone.state.interrupt=false;
  await current.getByRole("button",{name:"Retry",exact:true}).click();
  await current.getByText("Estate of Cruz",{exact:false}).first().waitFor();
  await capture(current,"recovered");
  // A subsequent change arrives after the original work and client release.
  // The case has a draft without a repeated date or saved docket link.
  stage="new evidence, familiar matter";
  const implicitId=randomUUID();
  await ownerApi({op:"office.action",action:"entry.add",payload:{caseId,id:implicitId,kind:"draft",title:"Proof of identity for the inventory",body:"Attach a photocopy of the certificate of live birth to the inventory."}});
  const amendment="The hearing previously set for January 28, 2027 is hereby RESET to February 18, 2027. Counsel shall submit a certified true copy of the birth certificate.";
  const amendedBytes=sampleOrder(amendment);
  const title="Amended-order-RTC-2025-102-"+("certified-copy-and-hearing-".repeat(4))+"office.pdf";
  current=desk.page;
  await current.setViewportSize({width:768,height:1024});
  await current.goto(origin+"/portal.html#decisions/"+caseId+"/new");
  await current.locator("#rv-upload > summary").click();
  const uploader=current.locator("#original-form");
  await nameField(uploader,"original").setInputFiles({name:title,mimeType:"application/pdf",buffer:amendedBytes});
  await nameField(uploader,"verified").check();
  const completed=await submit(current,uploader.getByRole("button",{name:"Preserve original"}),"office.upload.complete",undefined);
  const amendedFile=completed.result.id;
  await current.waitForFunction(id=>document.querySelector('#change-form [name=fileId]')?.value===id,amendedFile);
  const next=current.locator("#change-form");
  await next.locator("details.rv-origin > summary").click();
  await nameField(next,"sourceChannel").selectOption("email");
  await nameField(next,"receivedOn").fill("2026-12-09");
  await nameField(next,"sourceVersion").fill("Amended order 2");
  await nameField(next,"supersedes").selectOption(eventId);
  await nameField(next,"locator").fill("Page 1, paragraphs 1 and 2");
  await nameField(next,"passage").fill(amendment);
  await next.locator("#rv-analyze").click();
  assert.equal(await nameField(next,"newDate").inputValue(),"2027-02-18");
  await current.locator("#rv-effects").getByText("Proof of identity for the inventory",{exact:true}).waitFor();
  await nameField(next,"summary").fill("The hearing was reset. Confirm the required type of certificate.");
  await nameField(next,"uncertainty").fill("Service has not been verified. Check the certificate wording against the signed order.");
  await capture(current,"amended-order");
  // A declined navigation must preserve all unfinished work on the current device.
  let prompts=0;
  current.once("dialog",async dlg=>{prompts++;await dlg.dismiss()});
  await current.getByRole("link",{name:"All decisions"}).click();
  await current.waitForFunction(id=>location.hash.endsWith("/new/"+id),amendedFile);
  assert.equal(prompts,1);assert.equal(await nameField(next,"passage").inputValue(),amendment);
  await nameField(next,"verified").check();
  const resubmitted=await submit(current,next.getByRole("button",{name:"Save for review"}),"office.review","propose");
  const amendedId=resubmitted.result.id,route2="#decisions/"+caseId+"/"+amendedId;
  await current.locator("#decision-form").waitFor();
  const followup=await detail(),second=followup.changes.find(x=>x.id===amendedId);
  assert.equal(second.source_channel,"email");assert.equal(second.supersedes,eventId);
  assert.equal(second.received_on,"2026-12-09");assert.equal(second.source_version,"Amended order 2");
  assert.notEqual(second.file_hash,updated.changes[0].file_hash);
  assert.equal(followup.detail.files.length,2);
  const implied=followup.findings.find(x=>x.target===implicitId&&x.change_id===amendedId);
  assert.equal(implied?.connection,"inferred");
  assert.ok(implied.source&&amendment.includes(implied.source)&&implied.excerpt.includes("live birth"));
  assert.deepEqual(await clientRecords(),shared);
  stage="defer, recheck and correct in another session";
  const pause=current.locator("#decision-form");
  await nameField(pause,"reason").fill("Compare the original certificate direction before confirming.");
  await nameField(pause,"verified").check();
  await submit(current,pause.getByRole("button",{name:"Defer with reason"}),"office.review","decide");
  await current.getByRole("heading",{name:"Deferred by counsel"}).waitFor();
  assert.deepEqual(await clientRecords(),shared);
  current=phone.page;
  await current.setViewportSize({width:320,height:780});
  await current.goto(origin+"/portal.html"+route2);
  await current.getByRole("heading",{name:"Deferred by counsel"}).waitFor();
  await capture(current,"deferred");
  const recheck=current.locator("#decision-form"),finalBrief="Hearing reset to 18 February 2027. The order requires a certified true copy of the birth certificate. Service remains unconfirmed.";
  await nameField(recheck,"summary").fill(finalBrief);
  await nameField(recheck,"task").fill("Obtain the certified copy and check proof of service.");
  await nameField(recheck,"reason").fill("Checked both directions on the original page. The office receipt does not prove service.");
  await nameField(recheck,"verified").check();
  const nextAction=await submit(current,recheck.getByRole("button",{name:"Approve and assign"}),"office.review","decide");
  await recheck.waitFor({state:"detached"});
  const approvedAgain=await detail(),changed=approvedAgain.changes.find(x=>x.id===amendedId);
  assert.equal(changed.status,"corrected");assert.equal(changed.deferrals.length,1);assert.equal(changed.accepted_summary,finalBrief);
  assert.equal(approvedAgain.changes.find(x=>x.id===eventId).superseded_by,amendedId);
  assert.ok(!approvedAgain.changes.find(x=>x.id===eventId).release_current);
  assert.deepEqual(await clientRecords(),[]);
  assert.ok(nextAction.result.taskId);
  current=desk.page;
  await current.reload();
  await current.getByText(finalBrief,{exact:true}).first().waitFor();
  await capture(current,"correction-readback");
  const note="The new hearing date is 18 February 2027. Our office will contact you if we need a document.";
  await current.getByText("Prepare a client update",{exact:true}).click();
  const clientUpdate=current.locator("#rv-release");
  await clientUpdate.getByText(/Fictional client/).first().waitFor();
  await nameField(clientUpdate,"body").fill(note);
  await nameField(clientUpdate,"verified").check();
  await submit(current,clientUpdate.getByRole("button",{name:"Release to client portal"}),"office.review","publish");
  current=recipient.page;await current.reload();
  await current.getByText(note,{exact:true}).waitFor();
  const snapshots=await clientRecords();
  assert.equal(snapshots.length,1);assert.equal(snapshots[0].date,"2027-02-18");
  for(const excluded of [finalBrief,amendment,title,message,privateTask,"Service has not been verified.","2027-01-28"]){
    assert.ok(!JSON.stringify(snapshots).includes(excluded));
    assert.ok(!(await current.locator("body").innerText()).includes(excluded));
  }
  await capture(current,"amended-release");
  assert.deepEqual(errors,[]);
  const receipt={engine,artifacts:captures,scope:"Synthetic identities, local PGlite, real portal, service and SQL. No hosted verification.",operations:calls.length,corrected:true,clientReleaseVerified:true,amendmentVerified:true,indirectDraftFlagged:true};
  await writeFile(resolve(out,"evidence.json"),JSON.stringify(receipt,null,2));
  console.log(JSON.stringify(receipt));
} catch (error) {
  console.error(engine,stage,JSON.stringify({errors,calls:calls.slice(-10)}),current ? (await current.locator("body").innerText().catch(()=>"")).slice(-1700):"");
  throw error;
} finally {
  await browser?.close();
  server.close();
  await pg.close();
}
