// Fictional authorized projection, real preparation validator, simulated
// provider and storage. No external traffic, credentials or client materials.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { prepareDraft } from "../app/assisted-draft.mjs";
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
const caseId = "d4fb9748-d413-4b64-8f42-d47198339ad9",
  ownerId = "6be33414-d10b-454a-9d04-587c25f20bac",
  orderId = "ae48d4bf-ef64-480f-bb64-287b3a0b059d",
  fileId = "f178ef17-9f82-4782-9b14-66dc896c2ae4",
  workId = "917721d7-933b-4094-aa43-9fd2fbcda2d2";
const items = [
  {
    id: "order:" + orderId,
    kind: "order",
    title: "Amended-order-" + "for-review-".repeat(7) + "2027.pdf",
    locator: "Page 2, paragraph 4",
    body: "The hearing is reset to 23 June, subject to confirmation of attendance. <img src=x onerror=alert(1)>",
  },
  {
    id: "9973f29b-5fe2-49a0-8bd0-98073bab99d5",
    kind: "template",
    title: "Court preparation",
    locator: "Firm approval 7 · v2",
    body: "Review for {{reference}} · {{matter}}",
  },
].map((r) => ({ ...r, createdAt: "2026-12-09T12:01:00Z" }));
const detail = {
  cases: [
    {
      id: caseId,
      stage: "engaged",
      title: "Fictional matter",
      summary: "The brief lists the hearing on 16 June.",
      file_ref: "TEST-007",
    },
  ],
  entries: [],
  work: [
    {
      id: workId,
      case_id: caseId,
      label:
        "Review the draft hearing notice and confirm arrangements with counsel.",
      state: "open",
      due: "2027-06-12",
    },
  ],
};
const frame = "f".repeat(64),
  packet = {
    detail,
    frame,
    ownerId,
    fileHashes: { [fileId]: "b".repeat(64) },
    changes: [
      {
        id: orderId,
        file_id: fileId,
        owner_id: ownerId,
        case_id: caseId,
        file_hash: "b".repeat(64),
        status: "corrected",
        passage: items[0].body,
        locator: items[0].locator,
      },
    ],
  };
const sample = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/portal.css"><link rel="stylesheet" href="/portal-research.css"><main class="portal-wrap"><div id="panel"></div></main>
<script type="module">
import {mountResearch} from "/portal-research.js";
let failed=false;
const saved=window.saved=[];
const call=async(op,b)=>{
 if(op==="list")return {items:${JSON.stringify(items)}};
 if(op==="draft"){saved.push(b);if(!failed){failed=true;throw Error("Connection interrupted.");} return {id:b.id};}
 throw Error("Unexpected operation");
};
const assist=async (payload,signal)=>{
 if(window.hold) return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(Error("Stopped"))));
 return window.requestAssistance(payload);
};
await mountResearch(document.getElementById("panel"),{caseId:${JSON.stringify(caseId)},frame:${JSON.stringify(frame)},detail:${JSON.stringify(detail)},call,assist,refresh:async()=>{}});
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
    page.setDefaultTimeout(7000);
    let previews = 0,
      runs = 0,
      approved = false;
    await page.exposeFunction("requestAssistance", async (payload) => {
      const job = await prepareDraft({ packet, items, payload });
      const digest = "9".repeat(64),
        previewReceipt = "signed synthetic receipt";
      if (payload.preview) {
        previews++;
        return {
          materials: job.materials,
          digest,
          previewReceipt,
          eligible: approved,
          reason: "Material outside approved scope.",
        };
      }
      assert.equal(payload.confirmed, true);
      assert.equal(payload.digest, digest);
      assert.equal(payload.previewReceipt, previewReceipt);
      assert.equal(payload.workId, workId);
      assert.ok(payload.requestId);
      runs++;
      return {
        digest,
        receipt: "same session",
        model: "simulated Gemini",
        coverage: job.coverage,
        result: job.validate({
          points: [
            {
              direction: items[0].body.split(". ")[0] + ".",
              record: "W",
              excerpt: detail.work[0].label,
              focus: "setting",
              question: "Should we revise the hearing notice?",
              proposal:
                "Compare the hearing dates and prepare a revision for counsel.",
              gap: "condition",
              authority: "",
              lawQuote: "",
            },
          ],
        }),
      };
    });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url()),
        path = url.pathname;
      if (url.origin !== "http://127.0.0.1:28763") return route.abort();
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
    await page.goto("http://127.0.0.1:28763/");
    const btn = (name) => page.getByRole("button", { name, exact: true }),
      at = (selector) => page.locator(selector);
    const fit = async () =>
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        "Horizontal overflow at " + width,
      );
    const myDraft = page.getByLabel("Draft text"),
      inspect = btn("Review what Gemini would receive"),
      run = btn("Prepare for my review");
    await btn("Attach citation").click();
    await btn("Use template").click();
    const before = await myDraft.inputValue();
    assert.match(before, /TEST-007/);
    await page
      .getByText("Prepare from a reviewed order", { exact: true })
      .click();
    await page.getByLabel("Compare with").selectOption(workId);
    assert.equal(previews, 0);
    await inspect.click();
    await page.getByText("Material outside approved scope.").waitFor();
    assert.equal(await run.isVisible(), false);
    assert.equal(await at("img").count(), 0);
    assert.doesNotMatch(
      await at("[data-material]").innerText(),
      /TEST-007|Fictional matter/,
    );
    approved = true;
    await inspect.click();
    await run.waitFor();
    await run.click();
    await page.getByText(/confirm permission for this request first/).waitFor();
    assert.equal(runs, 0);
    await at("[data-allow]").check();
    await page.getByLabel("Level of detail").selectOption("detailed");
    assert.equal(await run.isVisible(), false);
    await page.evaluate(() => (window.hold = true));
    await inspect.click();
    await btn("Stop lookup").click();
    await page.getByText(/Lookup stopped/).waitFor();
    assert.equal(await myDraft.inputValue(), before);
    await page.evaluate(() => (window.hold = false));
    await inspect.click();
    await at("[data-allow]").check();
    await run.click();
    const insert = btn("Append to working draft");
    await insert.waitFor();
    assert.equal(runs, 1);
    assert.equal(await myDraft.inputValue(), before);
    assert.equal(await page.evaluate(() => window.saved.length), 0);
    await fit();
    await at("[data-suggestion]").screenshot({
      path: out + "/assisted-draft-" + engine + "-" + width + ".png",
    });
    await insert.click();
    await fit();
    const editorText = await myDraft.inputValue();
    assert.ok(editorText.startsWith(before));
    assert.match(editorText, /Should we revise the hearing notice/);
    await page
      .getByText("Prepare from a reviewed order", { exact: true })
      .click();
    await page.getByLabel("Level of detail").selectOption("concise");
    await inspect.click();
    await page.getByText(/different work item or writing format/).waitFor();
    await page
      .getByText("Prepare from a reviewed order", { exact: true })
      .click();
    await btn("Save private draft").click();
    await page.getByText(/Review the assisted writing against/).waitFor();
    const review = at("[data-write-check] input");
    await review.check();
    await myDraft.fill(editorText + "\nCounsel to check the signed original.");
    assert.equal(await review.isChecked(), false);
    await review.check();
    if (width === 320) {
      await btn("Remove reference 2").click();
      await review.check();
      await btn("Save private draft").click();
      await page.getByText(/Restore its references and propositions/).waitFor();
      assert.equal(await page.evaluate(() => window.saved.length), 0);
      await myDraft.fill("Counsel prepared a separate note.");
      await myDraft.fill("");
      assert.equal(await review.isVisible(), false);
    } else {
      await btn("Save private draft").click();
      await page.getByText("Connection interrupted.").waitFor();
      assert.match(
        await myDraft.inputValue(),
        /Counsel to check the signed original/,
      );
      await btn("Save private draft").click();
      await page.getByText("Private draft saved.").waitFor();
      const saves = await page.evaluate(() => window.saved);
      assert.deepEqual(saves[0], saves[1]);
      assert.equal(saves[0].frame, frame);
      assert.deepEqual(
        saves[0].sources,
        items.map((r) => r.id),
      );
      assert.ok(!("previewReceipt" in saves[0]));
      assert.deepEqual(saves[0].assistance, {
        receipt: "same session",
        style: "detailed",
        draftType: "brief",
        workId,
        reviewed: true,
      });
      assert.equal(await myDraft.inputValue(), "");
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      engine + " " + width + " assisted drafting, simulated transport passed",
    );
  }
} finally {
  await browser.close();
}
