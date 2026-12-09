// Render the real proposal form with a deliberately late, intercepted transport.
// All records are fictional and none of the browser requests can reach a host.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
const playwright = await import(
  process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright"
);
const engine = process.env.CALIBUGAN_QA_BROWSER || "webkit",
  out = process.env.CALIBUGAN_QA_OUTPUT || "screenshots";
const origin = "http://127.0.0.1:28764";
const order =
  "The applicant shall furnish the certified ledger. The inventory must also bear the auditor’s signature.";
const sample = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/portal.css"><link rel="stylesheet" href="/portal-review.css">
<main class="portal-wrap" id="portal-main"><div id="portal-content"></div></main>
<script type="module">
import {mountReview} from "/portal-review.js";
const caseId="fictional", fileId="one", draft="List the ledger and inventory as unsigned annexes.";
const brief={ref:"R1",kind:"brief",text:"The applicant is preparing a response on the custody of the original books. Only working copies of the quarterly register and inventory are in the office file. Counsel has requested a comparison against the signed office records before the response is finalised."};
const record={ref:"R2",kind:"draft",text:"Response outline\\n"+draft+" Identify the custodian by role, reserve the annex numbers and confirm that every numbered page is accounted for. Attach the working copies to the preparation set. Retain the original register for inspection. Confirm whether any updated instructions affect the annex descriptions."};
const note={ref:"R3",kind:"note",text:"Office record\\nThe copy of the inventory supplied for checking has a blank signature page. The custodian is away from the office until the next business day. The support team will compare the figures in the working copies against the original ledger when access is restored. Record the result of this check before amending the annexes."};
const packet=window.packet={frame:"f".repeat(64),fileHashes:{one:"b".repeat(64),two:"c".repeat(64)},cleanFiles:[fileId],links:[],releases:[],findings:[],changes:[],changeCount:0,incomplete:false,
 detail:{cases:[{id:caseId,file_ref:"SAMPLE 012",title:"Fictional ledger dispute",stage:"engaged",summary:brief.text}],
 files:[{id:fileId,mime:"application/pdf",name:"Order-"+"A".repeat(146)+".pdf",can_download:true},{id:"two",name:"Other original.pdf",mime:"application/pdf",can_download:false}],
 entries:[{id:"prep",case_id:caseId,kind:"draft",title:"Response outline",body:record.text},{id:"note",case_id:caseId,kind:"note",title:"Office record",body:note.text}],work:[]}};
window.active=true;
window.requests=[]; window.proposals=[]; window.aborts=0;
const effects=window.examples=["shall furnish the certified ledger","inventory must also bear the auditor’s signature"].map((source,i)=>({
 type:"draft", id:"prep",label:"Response outline", excerpt:draft,source,
 reason:i?"The annex list anticipates no signature.":"The annex list does not mention certification.",
 connection:i?"uncertain":"inferred",change:i?"Check the inventory signature.":"Verify the form of the ledger.",
 missing:i?"":"A certified copy is not identified.",review:"Check the original and amend the annex list as needed."}));
const call=async(group,action,payload,signal)=>{
 if(group!=="review")throw Error();
 if(action==="detail")return packet;
 if(action==="propose"){window.proposals.push(payload);return {id:"saved"};}
 if(action!=="assist") throw Error();
 window.requests.push(payload);
 const info={previewReceipt:"scoped preview",model:"Simulated comparison",digest:"e".repeat(64),coverage:"One passage and three records. Check the remaining pages separately."};
 const result={effects,questions:["Which annexes have already been signed?"]};
 const answer={...info,result,receipt:"synthetic receipt"};
 if(payload.preview){
  if(window.mode==="disabled")return {eligible:false,reason:"Comparison is disabled for this matter."};
  const records=window.mode==="injected"?[{...record,text:"<img src=x onerror=alert(1)> "+"Z".repeat(500)}]:[brief,record,note];
  return {...info,eligible:true,materials:{order:payload.passage,records}};
 }
 if(window.mode==="delayed"){
  signal.addEventListener("abort",()=>window.aborts++);
  await new Promise(done=>window.finish=done);
 }
 if(window.mode==="failed")throw new Error("PRIVATE ERROR DETAILS");
 if(window.mode==="forged")return {...answer,digest:"wrong"};
 if(window.mode==="wrong-record")return {...answer,result:{...result,effects:[{...effects[0],id:"unknown"}]}};
 if(window.mode==="fabricated")return {...answer,result:{...result,effects:[{...effects[0],excerpt:"Counterfeit quote"}]}};
 if(window.mode==="empty")return {...answer,result:{...result,effects:[]}};
 return answer;
};
await mountReview(document.getElementById("portal-content"),{route:"decisions",part:"new",caseId,scope:location.search.includes("live")?"live":"review",current:()=>window.active,notice:"",call});
</script></html>`;
const browser = await playwright[engine].launch({
  headless: true,
  ...(engine === "chromium" && process.env.CALIBUGAN_CHROMIUM
    ? { executablePath: process.env.CALIBUGAN_CHROMIUM }
    : {}),
});
try {
  await mkdir(out, { recursive: true });
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const issues = [];
  page.on("pageerror", (e) => issues.push(e.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()),
      name = url.pathname;
    if (url.origin !== origin) {
      issues.push("Unexpected origin");
      return route.abort();
    }
    if (name === "/")
      return route.fulfill({ contentType: "text/html", body: sample });
    if (
      !/^\/(?:portal(?:-review|-assisted-analysis|-transfer|-extract)?\.(?:js|css)|matter-(?:impact|directions)\.js|fonts\/(?:inter|newsreader)\.woff2)$/.test(
        name,
      )
    ) {
      issues.push(name);
      return route.abort();
    }
    const body = await readFile(new URL("../preview" + name, import.meta.url));
    return route.fulfill({
      body,
      contentType: name.endsWith(".js")
        ? "application/javascript"
        : name.endsWith(".css")
          ? "text/css"
          : "font/woff2",
    });
  });
  const locator = (s) => page.locator(s),
    button = (id) => locator("#rv-assist-" + id);
  const field = (name) => locator("#change-form [name=" + name + "]");
  const results = locator("[data-assist-effect]");
  const mode = (value) =>
    page.evaluate((value) => {
      window.mode = value;
    }, value);
  async function mount(width) {
    await page.setViewportSize({ width, height: width < 500 ? 812 : 920 });
    await page.goto(
      origin + "/?viewport=" + width + "#decisions/fictional/new/one",
    );
    await field("locator").fill("Page 2, paragraph 3");
    await field("passage").fill(order);
  }
  async function checkLayout(width, stage) {
    await page.evaluate(() => document.fonts.ready);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "Horizontal overflow at " + width,
    );
    const panel = locator("#rv-assist");
    assert(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "Panel overflow at " + width,
    );
    assert(
      await panel.evaluate((el) =>
        [...el.querySelectorAll("button:not([hidden]),label")].every(
          (node) => node.getBoundingClientRect().height >= 44,
        ),
      ),
      "Small touch control",
    );
    // Align the panel before capturing it. The normal page reserves space for
    // a sticky header, which can clip the last controls in element captures.
    await panel.evaluate((el) =>
      window.scrollBy(0, el.getBoundingClientRect().top),
    );
    await panel.screenshot({
      path: out + "/analysis-" + engine + "-" + width + "-" + stage + ".png",
    });
  }
  async function run() {
    await button("preview").click();
    assert(await button("run").isDisabled());
    await button("confirm").focus();
    await page.keyboard.press("Space");
    await button("run").click();
  }
  async function save() {
    await field("verified").check();
    await locator("#change-form button[type=submit]").click();
    return page.evaluate(() => window.proposals.at(-1));
  }
  for (const width of [320, 390, 768, 1280]) {
    await mount(width);
    await button("preview").click();
    assert.equal(await page.evaluate(() => window.requests.length), 1);
    assert.equal(await page.evaluate(() => window.requests[0].preview), true);
    assert(await button("run").isDisabled());
    assert(!(await button("confirm").isChecked()));
    assert.equal(await locator("#rv-assist img").count(), 0);
    assert.equal(await locator(".rv-excerpts p").first().textContent(), order);
    assert(
      await locator(".rv-excerpts").evaluate(
        (el) => el.scrollHeight > el.clientHeight,
      ),
    );
    await checkLayout(width, "preview");
    await button("confirm").focus();
    await page.keyboard.press("Space");
    await button("run").focus();
    await page.keyboard.press("Enter");
    await button("results").waitFor();
    assert.equal(await results.count(), 2);
    assert.equal(await locator("[data-assist-effect]:checked").count(), 0);
    assert.equal(await page.evaluate(() => window.requests.length), 2);
    const [preview, runRequest] = await page.evaluate(() => window.requests);
    assert.deepEqual(runRequest, {
      ...preview,
      preview: false,
      digest: "e".repeat(64),
      previewReceipt: "scoped preview",
      confirmed: true,
      requestId: runRequest.requestId,
    });
    assert.match(runRequest.requestId, /^[\da-f-]{36}$/);
    await field("verified").check();
    await results.first().check();
    assert(!(await field("verified").isChecked()));
    assert.match(await button("count").textContent(), /^1 of 2/);
    await checkLayout(width, "results");
    const proposal = await save();
    assert.deepEqual(proposal.assistance, {
      receipt: "synthetic receipt",
      effects: [await page.evaluate(() => window.examples[0])],
    });
    assert(!JSON.stringify(proposal).includes("Which annexes"));
    assert(!JSON.stringify(proposal).includes("The support team"));
  }
  await page.goto(origin + "/?live#decisions/fictional/new/one");
  await field("passage").waitFor();
  assert.equal(await locator("#rv-assist").count(), 0);
  assert(await locator("#rv-analyze").isVisible());
  await mount(325);
  await mode("injected");
  await button("preview").click();
  assert.equal(await locator("#rv-assist img").count(), 0);
  assert.match(await locator(".rv-excerpts").textContent(), /<img src=x/);
  assert(
    await locator(".rv-excerpts").evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1,
    ),
  );
  await mount(525);
  await run();
  await results.first().check();
  await results.last().check();
  const both = await save();
  assert.deepEqual(
    both.assistance.effects,
    await page.evaluate(() => window.examples),
  );
  await mount(550);
  await mode("disabled");
  await button("preview").click();
  assert.match(await button("status").textContent(), /disabled/);
  await locator("#rv-analyze").click();
  assert.match(await locator("#rv-effects").textContent(), /to check/);
  assert(!("assistance" in (await save())));
  await mount(620);
  for (const response of ["failed", "forged", "fabricated", "wrong-record"]) {
    await mode(response);
    await run();
    assert.match(await button("status").textContent(), /No usable comparison/);
    assert.equal(await results.count(), 0);
    assert(
      !(await locator("body")
        .innerText()
        .then((t) => t.includes("PRIVATE ERROR"))),
    );
  }
  await mode("empty");
  await run();
  assert.match(await button("status").textContent(), /Check the full file/);
  await button("cancel").click();
  assert(
    await button("preview").evaluate((node) => node === document.activeElement),
  );
  await mode("delayed");
  for (const fieldName of ["locator", "passage", "cancel"]) {
    await run();
    const before = await page.evaluate(() => window.aborts);
    if (fieldName === "cancel") await button("cancel").click();
    else
      await field(fieldName).fill(
        fieldName === "locator" ? "Page 4" : order + " Correction recorded.",
      );
    assert.equal(await page.evaluate(() => window.aborts), before + 1);
    await page.evaluate(() => window.finish());
    assert.equal(await results.count(), 0);
  }
  await run();
  await page.evaluate(() => {
    window.active = false;
    window.finish();
  });
  assert.equal(await results.count(), 0);
  await mount(630);
  await mode("delayed");
  await run();
  assert.equal(await save(), undefined);
  assert.match(
    await locator("#change-form output").textContent(),
    /cancel it before saving/,
  );
  await button("cancel").click();
  await page.evaluate(() => window.finish());
  assert(!("assistance" in (await save())));
  await mount(636);
  await run();
  await results.first().check();
  await field("locator").fill("Page 3");
  assert.equal(await results.count(), 0);
  assert(!("assistance" in (await save())));
  await mount(680);
  await mode("delayed");
  await run();
  page.once("dialog", (dialog) => dialog.accept());
  await field("fileId").selectOption("two");
  await page.evaluate(() => window.finish());
  assert.equal(await page.evaluate(() => window.aborts), 1);
  assert.equal(await results.count(), 0);
  const before = await page.evaluate(() => window.requests.length);
  await button("preview").click();
  assert.match(await button("status").textContent(), /security check/);
  assert.equal(await page.evaluate(() => window.requests.length), before);
  await mount(880);
  await mode("delayed");
  await run();
  await page.evaluate(() =>
    document.querySelector("#portal-content").replaceChildren(),
  );
  await page.waitForFunction(() => window.aborts === 1);
  await page.evaluate(() => window.finish());
  assert.equal(await results.count(), 0);
  assert.deepEqual(issues, []);
  console.log(
    engine +
      " · synthetic, intercepted proposal form passed at 320, 390, 768 and 1280 px, including consent, selective save, session loss, stale responses and source changes.",
  );
} finally {
  await browser.close();
}
