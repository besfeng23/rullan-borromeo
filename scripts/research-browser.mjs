// Synthetic portal component and intercepted transport. No real research, credentials or provider traffic.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
const playwright = await import(
  process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright"
);
const engine = process.env.CALIBUGAN_QA_BROWSER || "webkit",
  out = process.env.CALIBUGAN_QA_OUTPUT || "screenshots";
const browser = await playwright[engine].launch({
  headless: true,
  ...(engine === "chromium" && process.env.CALIBUGAN_CHROMIUM
    ? { executablePath: process.env.CALIBUGAN_CHROMIUM }
    : {}),
});
const sample = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/portal.css"><link rel="stylesheet" href="/portal-research.css">
<main class="portal-wrap"><div id="panel"></div></main>
<script type="module">
import {mountResearch} from "/portal-research.js";
const requests=window.requests=[];
let rows=[
 {id:"order:87d0302b-be14-4fbd-9d7b-0a4f0f139731",kind:"order",title:"Order-2027-01.pdf",locator:"Page 2, paragraph 4",body:"The hearing moves to January 28. <img src=x onerror=alert(1)>"},
 {id:"7ac731f6-4f04-435d-9854-5749451b7582",kind:"template",title:"Hearing review",locator:"Firm register 02 · v4",body:"{{matter}} · {{reference}}"},
].map(row=>({...row,createdAt:new Date("2026-12-09").toISOString()}));
let failed=false;
const call=async(op,b)=>{
 requests.push({op,b});
 if(op==="list")return {items:rows};
 if(op==="library"){
   const snippet="This fictional amendment adds a separate coverage check.";
   const edition={code:"amendment",title:"Synthetic coverage amendment",edition:"2025-02-04",retrievedAt:"2026-12-09T00:00:00Z",version:"b".repeat(64),sections:[{section:1,heading:"Coverage",body:"Section 1. "+snippet}]};
   const prior={...edition,code:"rule13a",title:"Synthetic historical coverage",edition:"2024-11-26",sections:[{section:1,heading:"Coverage",body:"The historical coverage is for comparison only."}]};
   const unavailable=["commerce","affidavits","authentication","video","portal"].map((code)=>({code,title:"Fictional text "+code,reason:"Unavailable"}));
   const results=[{code:"amendment",section:1,why:"Check the later coverage clause.",passage:snippet},{code:"rule13a",section:1,why:"Read only for historical context.",passage:prior.sections[0].body}];
   return {editions:[edition,prior],unavailable,questions:[{label:"Coverage",question:"Which proceedings are covered?",limit:"Check publication and court level.",results,missing:[]},{label:"Exhibit",question:"How should the exhibit be authenticated?",limit:"Verify admissibility separately.",results:[],missing:[{code:"authentication",section:2}]}]};
 }
 if(op==="official")return {code:b.code,title:"Synthetic rule, not a live authority",edition:"2024-11-26",retrievedAt:new Date().toISOString(),version:"a".repeat(64),sections:[{section:1,heading:"Coverage",body:"Placeholder for section one."},{section:2,heading:"Record checks",body:"This is a synthetic passage for checking an electronic record. "+"Long text. ".repeat(160)}]};
 if(op==="capture"){rows.unshift({id:b.id,body:b.quote,title:"Synthetic public passage",locator:"Philippines · sec. 2 · edition 2024-11-26",kind:"authority",url:"https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/99055",createdAt:new Date().toISOString()});return {id:b.id};}
 if(op==="add"){rows.unshift({...b,createdAt:new Date().toISOString()});return {id:b.id};}
 if(op==="draft"&&!failed){failed=true;throw new Error("Connection interrupted.");}
 if(op==="draft")return {id:b.id};
 throw new Error(op);
};
const caseId="5ef57cd7-2675-4c2a-b6dd-85115e7a2ebf";
await mountResearch(document.querySelector("#panel"),{call,caseId,detail:{entries:[{case_id:caseId,kind:"draft",id:"e428d1d7-7040-4cb4-8ecb-2b97850777fa",created_at:"2026-12-09",title:"Existing private draft",body:"Earlier counsel text."}],cases:[{id:caseId,stage:"engaged",file_ref:"REG-12",title:"Estate of Cruz",summary:"A short summary."}]},saveDraft:async()=>{},refresh:async()=>{}});
</script></html>`;
try {
  await mkdir(out, { recursive: true });
  for (const width of [320, 390, 820, 1280]) {
    const page = await browser.newPage({
      serviceWorkers: "block",
      viewport: { width, height: 940 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5500);
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url()),
        path = url.pathname;
      if (url.origin !== "http://127.0.0.1:28762") return route.abort();
      if (path === "/")
        return route.fulfill({
          status: 200,
          contentType: "text/html",
          body: sample,
        });
      if (
        !/^\/(?:portal(?:-research|-authorities|-revisions)?\.(?:js|css)|fonts\/[a-z]+\.woff2)$/.test(
          path,
        )
      )
        return route.abort();
      return route.fulfill({
        contentType: path.endsWith(".js")
          ? "text/javascript"
          : path.endsWith(".css")
            ? "text/css"
            : "font/woff2",
        body: await readFile("preview" + path),
      });
    });
    await page.goto("http://127.0.0.1:28762/");
    const btn = (name) => page.getByRole("button", { name, exact: true }),
      fit = async () =>
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
          "Overflow at " + width,
        );
    await page.getByText("Read passage", { exact: true }).click();
    await fit();
    assert.equal(await page.locator("img").count(), 0);
    await btn("Attach citation").click();
    await btn("Use template").click();
    await page.getByText("Review appended references", { exact: true }).click();
    await fit();
    assert.equal(
      await page.getByLabel("Draft text").inputValue(),
      "Estate of Cruz · REG-12",
    );
    await page.screenshot({
      path: out + "/research-" + engine + "-" + width + ".png",
      fullPage: true,
    });
    await page.getByLabel("Search collection").fill("estate unavailable");
    await page.getByText(/No saved item matches/).waitFor();
    await page.getByText("Add a source or template", { exact: true }).click();
    await page.getByLabel("Save as").selectOption("authority");
    await page.locator("[data-add] [name=title]").fill("Research test");
    await page.locator("[data-add] [name=locator]").fill("Article 3");
    await page
      .getByLabel("Official source URL")
      .fill("https://elibrary.judiciary.gov.ph/thebookshelf/11");
    await page.getByLabel("Exact passage").fill("A synthetic excerpt.");
    await page.getByLabel(/I checked this quotation/).check();
    await fit();
    await btn("Save to collection").click();
    await page.getByText("Research test", { exact: true }).waitFor();
    assert.equal(
      await page.getByLabel("Draft text").inputValue(),
      "Estate of Cruz · REG-12",
    );
    await btn("Save private draft").click();
    await page.getByText("Connection interrupted.").waitFor();
    await btn("Save private draft").click();
    await page.getByText("Private draft saved.").waitFor();
    const drafts = await page.evaluate(() =>
      window.requests.filter((row) => row.op === "draft"),
    );
    assert.deepEqual(drafts[0], drafts[1]);
    assert.equal(drafts[0].b.sources.length, 2);
    await page.getByText("Search official text", { exact: true }).click();
    const compare = btn("Compare official sources");
    await compare.click();
    await page.getByText(/Partial results/).waitFor();
    await page.getByText(/Check the later coverage clause/).waitFor();
    await fit();
    const researchQuestion = page.getByLabel("Research question");
    await researchQuestion.selectOption({ index: 1 });
    await page.getByText(/Incomplete comparison/).waitFor();
    assert.equal(await page.locator("[data-readings] article").count(), 0);
    await researchQuestion.selectOption({ index: 0 });
    const across = page.getByLabel("Or find words across editions");
    await across.fill("private words unavailable");
    await page.getByText(/No match in the available selection/).waitFor();
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify(window.requests).includes("private words unavailable"),
      ),
      false,
    );
    await across.fill("coverage");
    assert.equal(await page.locator("[data-readings] article").count(), 2);
    await across.fill("");
    await page
      .locator("[data-compare-sources]")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.screenshot({
      path: out + "/research-compare-" + engine + "-" + width + ".png",
    });
    await page.locator("[data-readings] article button").first().click();
    assert.equal(
      await page
        .locator("[data-section-text]")
        .evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd)),
      "This fictional amendment adds a separate coverage check.",
    );
    await btn("Use highlighted text").click();
    page.once("dialog", (d) => d.dismiss());
    await page.locator("[data-readings] article button").last().click();
    assert.match(
      await page.getByLabel("Continuous quotation").inputValue(),
      /fictional amendment/,
    );
    await page.getByLabel("Continuous quotation").fill("");
    await page
      .getByRole("combobox", { name: "Official edition" })
      .selectOption("rule13a");
    await btn("Retrieve official text").click();
    await page
      .getByLabel("Find words in this edition")
      .fill("electronic record");
    const section = page.getByLabel("Retrieved section", { exact: true });
    await section.evaluate((el) => el.setSelectionRange(0, 61));
    await btn("Use highlighted text").click();
    assert.match(
      await page.getByLabel("Continuous quotation").inputValue(),
      /synthetic passage/,
    );
    await page.getByLabel(/I checked this passage/).check();
    await btn("Check and save quotation").click();
    await page.getByText("Synthetic public passage", { exact: true }).waitFor();
    await page
      .locator("[data-item]")
      .filter({ hasText: "Synthetic public passage" })
      .locator("[data-cite]")
      .click();
    await page
      .getByText("Compare or revise a saved draft", { exact: true })
      .click();
    await page
      .getByRole("combobox", { name: /Prior draft/ })
      .selectOption({ index: 1 });
    await btn("Start with earlier text").click();
    await page
      .getByLabel("Proposition supported by this passage")
      .fill("This is a synthetic proposition.");
    await btn("Build cited preparation note").click();
    await page.getByText(/Confirm the proposition against/).waitFor();
    await page.getByLabel(/I checked this proposition/).check();
    await btn("Build cited preparation note").click();
    await btn("Compare passages").click();
    await page
      .locator("[data-difference]")
      .getByText(/synthetic proposition/)
      .waitFor();
    await fit();
    assert.equal(
      await page.locator(".matter-research").getAttribute("data-unsaved"),
      "true",
    );
    await page.screenshot({
      path: out + "/research-checked-" + engine + "-" + width + ".png",
      fullPage: true,
    });
    await btn("Save private draft").click();
    await page.getByText("Private draft saved.").waitFor();
    const final = await page.evaluate(
      () => window.requests.filter((r) => r.op === "draft").at(-1).b,
    );
    assert.equal(final.claims[0].confirmed, true);
    assert.equal(final.parent, "e428d1d7-7040-4cb4-8ecb-2b97850777fa");
    assert.equal(
      await page.locator(".matter-research").getAttribute("data-unsaved"),
      null,
    );
    await fit();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(engine, width, "research and drafting passed");
  }
} finally {
  await browser.close();
}
