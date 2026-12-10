// No supplied or live files. Generate valid, small PDFs with an actual text
// layer, an image-only page and a harmless ignored document-open action.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const { chromium, webkit } = await import(process.env.CALIBUGAN_PLAYWRIGHT_MODULE || "playwright");
const engine = process.env.CALIBUGAN_QA_BROWSER || "chromium";
assert.ok(["chromium", "webkit"].includes(engine));

function makePdf(lines) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (this.syntheticScriptRan=true) >> >>",
    `<< /Type /Pages /Count ${lines.length} /Kids [${lines.map((_, i) => 4 + i * 2 + " 0 R").join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const line of lines) {
    const content =
      typeof line === "object" && line
        ? line.content
        : line === null
          ? "q 50 0 0 50 0 0 cm BI /W 1 /H 1 /CS /DeviceGray /BPC 8 /F /ASCIIHexDecode ID 00> EI Q"
          : `BT /F1 10 Tf 12 TL 36 720 Td (${line.split("\n").join(") Tj T* (")}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  }
  let pdf = "%PDF-1.7\n",
    offsets = "";
  for (const [index, obj] of objects.entries()) {
    offsets += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  return (
    pdf +
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${pdf.length}\n%%EOF\n`
  );
}

const assets = new Set([
  "/portal-extract.js",
  "/assets/pdf-reader.js",
  "/assets/pdf-worker.js",
  "/assets/order-ocr.js",
  "/portal-page-check.css",
  "/portal.css",
  "/portal-review.css",
]);
const headers = JSON.parse(await readFile("vercel.json", "utf8")).headers;
const cspFor = (source) =>
  headers
    .find((rule) => rule.source === source)
    .headers.find((header) => header.key === "Content-Security-Policy").value;
const portalCsp = cspFor("/(portal|consultation).html");
const workerCsp = cspFor("/assets/pdf-worker.js");
assert.match(workerCsp, /connect-src 'none'/);
assert.match(workerCsp, /script-src 'none'/);
assert.doesNotMatch(portalCsp, /unsafe-eval|unsafe-inline/);
const ocrCsp = cspFor("/assets/order-ocr.js");
assert.match(ocrCsp, /script-src 'wasm-unsafe-eval'; connect-src 'none'/);
assert.doesNotMatch(ocrCsp, /'unsafe-eval'|'unsafe-inline'|https:|blob:|data:/);
const requested = [],
  unexpected = [];
const server = createServer(async (req, res) => {
  try {
    const path = req.url;
    if (
      path !== "/" &&
      !assets.has(path) &&
      !["/fonts/inter.woff2", "/fonts/newsreader.woff2"].includes(path) &&
      !/^\/assets\/pdf-fonts\/[a-zA-Z.\-]+$/.test(path)
    ) {
      unexpected.push(path);
      res.writeHead(404);
      res.end();
      return;
    }
    const body =
      path === "/"
        ? '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/portal.css"><link rel="stylesheet" href="/portal-review.css"><link rel="stylesheet" href="/portal-page-check.css"><title>Local PDF checks</title><main class="rv"><div class="rv-grid"><section class="rv-sheet"><form><div id="proof"></div></form></section></div></main>'
        : await readFile("dist" + path);
    res.writeHead(200, {
      "Content-Type":
        path === "/"
          ? "text/html"
          : path.endsWith(".css")
            ? "text/css"
            : path.endsWith(".ttf")
              ? "font/ttf"
              : path.endsWith(".woff2")
                ? "font/woff2"
                : "text/javascript",
      "Content-Security-Policy":
        path === "/assets/pdf-worker.js" ? workerCsp : path === "/assets/order-ocr.js" ? ocrCsp : portalCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
    requested.push(path);
  } catch {
    res.writeHead(500);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await { chromium, webkit }[engine].launch({
    headless: true,
    ...(engine === "chromium" && process.env.CALIBUGAN_CHROMIUM
      ? { executablePath: process.env.CALIBUGAN_CHROMIUM }
      : {}),
  });
  const page = await browser.newPage();
  page.on("pageerror", (error) => unexpected.push(error.name));
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin || request.method() !== "GET")
      unexpected.push("Unexpected request");
  });
  await page.goto(origin);
  const extract = (pdf) =>
    page.evaluate(async (contents) => {
      const { extractOrder } = await import("/portal-extract.js");
      return extractOrder(new Blob([contents], { type: "application/pdf" }));
    }, pdf);
  const line = "The hearing on January 14, 2027 is reset to January 28, 2027.";
  const third = "All other provisions remain in effect.";
  const result = await extract(makePdf([line, null, third]));
  assert.deepEqual(
    result.pages.map(({ number, text }) => ({ number, text })),
    [
      { number: 1, text: line },
      { number: 2, text: "" },
      { number: 3, text: third },
    ],
    JSON.stringify(result),
  );
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Page 2.*no readable text/);
  assert.equal(result.text, "", "A missing page must not produce an automatic suggestion");
  assert.equal((await extract(makePdf([line]))).text, line);
  assert.equal((await extract(makePdf([line.replace("28", "29")]))).text, line.replace("28", "29"));
  assert.equal(requested.includes("/assets/order-ocr.js"), false);
  const onlyFooter = await extract(
    makePdf([{ content: "BT /F1 10 Tf 36 32 Td (Page 4. Hearing January 28, 2027) Tj ET" }]),
  );
  assert.equal(onlyFooter.text, "");
  assert.match(onlyFooter.warnings.join(" "), /footer/);
  assert.equal(await page.evaluate(() => Boolean(window.syntheticScriptRan)), false);
  const partial = await extract(makePdf(Array(41).fill(line)));
  assert.equal(partial.pages.length, 40);
  assert.match(partial.warnings.join(" "), /40 of 41/);
  const clipped = await extract(
    makePdf(Array(40).fill(Array(30).fill("Synthetic court order. ".repeat(3)).join("\n"))),
  );
  assert.equal(clipped.text, "");
  const recovered = clipped.pages.map((p) => p.text).join("\n\n").length;
  assert.ok(recovered <= 60000 && recovered > 50000);
  assert.match(clipped.warnings.join(" "), /Text limit reached/);
  const broken = await extract("%PDF-1.7\nBroken private sentinel");
  assert.equal(broken.text, "");
  assert.ok(broken.warnings.length && !JSON.stringify(broken).includes("sentinel"));
  assert.equal(
    await page.evaluate(
      async (contents) => {
        const { extractOrder } = await import("/portal-extract.js");
        const controller = new AbortController();
        const reading = extractOrder(new Blob([contents], { type: "application/pdf" }), {
          signal: controller.signal,
        });
        controller.abort();
        return reading.then(
          () => false,
          (error) => error.cancelled === true,
        );
      },
      makePdf([line]),
    ),
    true,
  );
  // The scan has no text-layer copy of the obligation. The only way to
  // recover it is to render the page and actually run the OCR engine.
  const image = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 1440;
    c.height = 800;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = "black";
    ctx.font = "48px sans-serif";
    ctx.fillText("The parties must bring the original receipts.", 80, 160);
    ctx.fillText("Submit two copies of the inventory.", 80, 260);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    const gray = new Uint8Array(c.width * c.height);
    for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4];
    const stream = new Blob([gray]).stream().pipeThrough(new CompressionStream("deflate"));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    return Array.from(compressed, (x) => x.toString(16).padStart(2, "0")).join("");
  });
  const body = `q 576 0 0 320 18 388 cm BI /W 1440 /H 800 /CS /DeviceGray /BPC 8 /F [/ASCIIHexDecode /FlateDecode] ID ${image}> EI Q`;
  const scanned = makePdf([{ content: body }]);
  const mixed = makePdf([
    { content: body + " BT /F1 12 Tf 36 280 Td (Electronic signature and other text.) Tj ET" },
  ]);
  const trailing = makePdf([
    { content: "BT /F1 12 Tf 36 280 Td (Electronic signature and other text.) Tj ET " + body },
  ]);
  assert.equal((await extract(trailing)).text, "");
  const manyTextOps = "BT /F1 10 Tf 36 300 Td " + "(Test) Tj 0 1 Td ".repeat(900) + " ET ";
  const interruptedImage = await extract(makePdf([{ content: manyTextOps + body }]));
  assert.equal(interruptedImage.text, "", "A truncated operator list must not imply a text-only page");
  const mixedResult = await extract(mixed);
  assert.equal(mixedResult.text, "", JSON.stringify(mixedResult));
  assert.match(mixedResult.warnings.join(" "), /incomplete/);
  const attach = async (source, revokeOn = 0) =>
    page.evaluate(
      async ({ source, revokeOn }) => {
        const { extractOrder, mountPageCheck } = await import("/portal-extract.js");
        const file = new Blob([source], { type: "application/pdf" });
        const result = await extractOrder(file);
        const controller = new AbortController();
        window.stopRead = () => controller.abort();
        window.received = null;
        window.lost = false;
        window.access = 0;
        mountPageCheck(document.querySelector("#proof"), {
          file,
          result,
          signal: controller.signal,
          current: () => true,
          authorize: async () => ++window.access !== revokeOn,
          onUnavailable: () => (window.lost = true),
          onPassage: (x) => (window.received = x),
        });
      },
      { source, revokeOn },
    );
  await attach(makePdf([line]));
  const preview = page.locator("[data-preview]"),
    ocr = page.locator("[data-ocr]"),
    copy = page.locator("[data-use]");
  await preview.click();
  await copy.waitFor({ state: "visible" });
  assert.equal(await page.locator("textarea").inputValue(), line);
  assert.ok(
    await page.evaluate(() => {
      const c = document.querySelector("canvas");
      const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      return px.some((v, i) => i % 4 === 0 && v < 120);
    }),
    "The standard PDF font must render ink",
  );
  await attach(scanned);
  await preview.click();
  await page.waitForFunction(
    () =>
      document.querySelector("canvas") ||
      document.querySelector("[data-state]").textContent.includes("unavailable"),
  );
  assert.ok(await page.locator("canvas").count(), await page.locator("[data-state]").textContent());
  await ocr.click();
  await page.waitForFunction(() => !document.querySelector("[data-ocr]").disabled, {}, { timeout: 55000 });
  const text = await page.locator("textarea").inputValue();
  assert.match(
    text,
    /original receipts/i,
    JSON.stringify({ text, status: await page.locator("[data-state]").textContent() }),
  );
  assert.match(text, /two copies/i);
  assert.equal(await page.evaluate(() => window.received), null);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
      "Overflow at " + width,
    );
    if (width === 390 || width === 1280) {
      const { mkdir } = await import("node:fs/promises");
      const dir = (process.env.CALIBUGAN_QA_OUTPUT || "screenshots") + "/ocr";
      await mkdir(dir, { recursive: true });
      await page.screenshot({ path: dir + "/" + engine + "-" + width + ".png", fullPage: true });
    }
  }
  await page.locator("textarea").evaluate((e) => e.setSelectionRange(0, e.value.indexOf("\n")));
  await copy.click();
  const received = await page.evaluate(() => window.received);
  assert.equal(received.number, 1);
  assert.match(received.text, /original receipts/i);
  assert.doesNotMatch(received.text, /two copies/i);
  assert.match(received.warning, /OCR/);
  await page.evaluate(() => window.stopRead());
  assert.equal(await page.locator("canvas").count(), 0);
  await attach(mixed, 4);
  await preview.click();
  await ocr.click();
  await page.waitForFunction(() => window.lost, {}, { timeout: 55000 });
  assert.equal(await page.locator("#proof").textContent(), "");
  assert.equal(await page.evaluate(() => window.received), null);
  // A degraded page with tiny disconnected ink marks must abstain.
  const degraded = makePdf([
    {
      content:
        "q 240 0 0 140 32 550 cm BI /W 4 /H 4 /CS /DeviceGray /BPC 8 /F /ASCIIHexDecode ID ff00ffffffffff00ffff00ff00ffffff> EI Q",
    },
  ]);
  await attach(degraded);
  await preview.click();
  await ocr.click();
  await page.getByText(/No reliable scan result/).waitFor({ timeout: 55000 });
  assert.equal(await copy.isVisible(), false);
  await attach(scanned);
  await preview.click();
  await ocr.waitFor({ state: "visible" });
  await page.evaluate(() => {
    document.querySelector("[data-ocr]").click();
    document.querySelector("[data-stop]").click();
  });
  assert.equal(await page.locator("canvas").count(), 0);
  assert.equal(await page.evaluate(() => window.received), null);
  for (const asset of assets) assert.ok(requested.includes(asset), asset);
  assert.deepEqual(unexpected, []);
  console.log(
    engine +
      " passed actual English OCR, text and mixed pages, page comparison, stale authorization, cancellation, limits and local-only transport.",
  );
} finally {
  await browser?.close();
  server.close();
}
