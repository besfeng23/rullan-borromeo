import { runtime } from "./assistance-runtime.mjs";
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
const engines = await import(
  process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright"
);
const name = process.env.CALIBUGAN_QA_BROWSER || "webkit",
  base = "http://127.0.0.1:28340",
  out = resolve(
    process.env.CALIBUGAN_QA_OUTPUT || "screenshots",
    "integrated-assistance",
  );
assert(["chromium", "webkit"].includes(name));
await mkdir(out, { recursive: true });
const calls = [];
let count = 0,
  submitted;
const f = await runtime(
  async (url, opts) => {
    count++;
    const m = JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text);
    assert.equal(m.order, f.passage);
    assert(!opts.body.includes(f.fileId));
    const effect = {
      record: m.records.find((r) => r.kind === "draft").ref,
      direction: m.order,
      excerpt: "Counsel will appear at the hearing",
      relation: "setting",
      connection: "inferred",
      gap: "scope",
    };
    const result = {
      effects: [
        effect,
        { ...effect, direction: "RESET to January 28, 2027", gap: "condition" },
      ],
      questions: ["service"],
    };
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(result) }] },
        },
      ],
      usageMetadata: { totalTokenCount: 631 },
    });
  },
  { CALIBUGAN_GEMINI_API_KEY: "synthetic" },
);
const browser = await engines[name].launch({
  headless: true,
  ...(name === "chromium"
    ? { executablePath: process.env.CALIBUGAN_CHROMIUM }
    : {}),
});
const page = await browser.newPage({
  viewport: { width: name === "chromium" ? 1280 : 390, height: 940 },
  serviceWorkers: "block",
});
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (err) => errors.push(err.message));
const rules = JSON.parse(await readFile("vercel.json", "utf8")).headers;
const policy = rules.find(
  (r) => r.source === "/(portal|consultation).html",
).headers;
await page.route("**/*", async (route) => {
  const req = route.request(),
    u = new URL(req.url());
  if (u.origin !== base) {
    errors.push("external request");
    return route.abort();
  }
  if (u.pathname === "/api/client-portal") {
    const b = req.postDataJSON();
    if (b.action === "propose") submitted = b.payload;
    try {
      const json = await f.api(
        new Request("https://test.invalid", { method: "POST" }),
        b,
      );
      calls.push([b.op, b.action || "-", 200]);
      return route.fulfill({ status: 200, json });
    } catch (e) {
      calls.push([b.op, b.action || "-", e.status || 500]);
      return route.fulfill({
        status: e.status || 500,
        json: { error: e.message },
      });
    }
  }
  const path = resolve("dist", "." + decodeURIComponent(u.pathname));
  assert(path.startsWith(resolve("dist") + sep));
  return route.fulfill({
    path,
    headers: Object.fromEntries(
      (path.endsWith("/portal.html") ? policy : []).map((h) => [
        h.key,
        h.value,
      ]),
    ),
  });
});
try {
  const off = await f.preview(await f.analysis());
  assert.equal(off.eligible, false);
  f.env.CALIBUGAN_ASSISTANCE_DIGESTS = off.digest;
  await page.goto(
    base +
      "/portal.html?scope=review#decisions/" +
      f.caseId +
      "/new/" +
      f.fileId,
  );
  const form = page.locator("#change-form");
  await form.waitFor();
  const field = (k) => form.locator("[name=" + k + "]");
  await field("locator").fill("Page 1");
  await field("passage").fill(f.passage);
  await page.locator("#rv-analyze").click();
  await page.locator("#rv-assist-preview").click();
  await page.locator("#rv-assist-confirm").waitFor();
  assert.equal(count, 0);
  await page.locator("#rv-assist-confirm").check();
  await page.locator("#rv-assist-run").click();
  const items = page.locator("[data-assist-effect]");
  await items.first().waitFor();
  assert.equal(await items.count(), 2);
  assert.equal(count, 1);
  assert.equal(await page.locator("[data-assist-effect]:checked").count(), 0);
  await items.last().check();
  await page
    .locator("#rv-assist")
    .screenshot({ path: out + "/" + name + "-comparison.png" });
  await field("summary").fill("Revised hearing set for January 28, 2027.");
  await field("verified").check();
  await form.locator("button[type=submit]").click();
  await page.locator("#decision-form").waitFor();
  assert.equal(submitted.assistance.effects.length, 1);
  assert.equal(
    submitted.assistance.effects[0].source,
    "RESET to January 28, 2027",
  );
  await page.reload();
  await page.locator("#decision-form").waitFor();
  const expected = (await f.detail()).findings.find(
    (r) => r.target === f.draftId,
  );
  assert(expected.reason.includes("Selected comparison"));
  assert.equal(expected.reason.split("Selected comparison").length, 2);
  assert(
    (await page.locator("#effects").innerText()).includes(
      "Selected comparison",
    ),
  );
  await page
    .locator("#effects")
    .screenshot({ path: out + "/" + name + "-persisted.png" });
  assert.deepEqual(errors, []);
  const info = {
    name,
    model: "synthetic intercepted",
    selectedOfTwo: 1,
    readAfterReload: true,
    errors,
    calls,
  };
  console.log(info);
  await writeFile(out + "/" + name + ".json", JSON.stringify(info, null, 2));
} catch (e) {
  console.error({ calls, errorCount: errors.length });
  throw e;
} finally {
  await browser.close();
  await f.pg.close();
}
