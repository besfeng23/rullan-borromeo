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
 if(op==="add"){rows.unshift({...b,createdAt:new Date().toISOString()});return {id:b.id};}
 if(op==="draft"&&!failed){failed=true;throw new Error("Connection interrupted.");}
 if(op==="draft")return {id:b.id};
 throw new Error(op);
};
const caseId="5ef57cd7-2675-4c2a-b6dd-85115e7a2ebf";
await mountResearch(document.querySelector("#panel"),{call,caseId,detail:{cases:[{id:caseId,stage:"engaged",file_ref:"REG-12",title:"Estate of Cruz",summary:"A short summary."}]},saveDraft:async()=>{},refresh:async()=>{}});
</script></html>`;
try {
  await mkdir(out, { recursive: true });
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 940 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5500);
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url()),
        path = url.pathname;
      if (url.origin !== "https://practice.test") return route.abort();
      if (path === "/")
        return route.fulfill({
          status: 200,
          contentType: "text/html",
          body: sample,
        });
      if (
        !/^\/(?:portal(?:-research)?\.(?:js|css)|fonts\/[a-z]+\.woff2)$/.test(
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
    await page.goto("https://practice.test/");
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
    await fit();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(engine, width, "research and drafting passed");
  }
} finally {
  await browser.close();
}
