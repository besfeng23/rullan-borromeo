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
    const content = line === null
      ? "q 50 0 0 50 0 0 cm BI /W 1 /H 1 /CS /DeviceGray /BPC 8 /F /ASCIIHexDecode ID 00> EI Q"
      : `BT /F1 10 Tf 12 TL 36 720 Td (${line.split("\n").join(") Tj T* (")}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  }
  let pdf = "%PDF-1.7\n", offsets = "";
  for (const [index, obj] of objects.entries()) {
    offsets += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  return pdf + `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

const assets = new Set(["/portal-extract.js", "/assets/pdf-reader.js", "/assets/pdf-worker.js"]);
const headers = JSON.parse(await readFile("vercel.json", "utf8")).headers;
const cspFor = (source) => headers.find((rule) => rule.source === source).headers.find((header) => header.key === "Content-Security-Policy").value;
const portalCsp = cspFor("/(portal|consultation).html");
const workerCsp = cspFor("/assets/pdf-worker.js");
assert.match(workerCsp, /connect-src 'none'/);
assert.match(workerCsp, /script-src 'none'/);
assert.doesNotMatch(portalCsp, /unsafe-eval|unsafe-inline/);
const requested = [], unexpected = [];
const server = createServer(async (req, res) => {
  try {
    const path = req.url;
    if (path !== "/" && !assets.has(path)) { res.writeHead(404); res.end(); return; }
    const body = path === "/" ? "<!doctype html><title>Local PDF checks</title>" : await readFile("dist" + path);
    res.writeHead(200, {
      "Content-Type": path === "/" ? "text/html" : "text/javascript",
      "Content-Security-Policy": path === "/assets/pdf-worker.js" ? workerCsp : portalCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
    requested.push(path);
  } catch { res.writeHead(500); res.end(); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await ({ chromium, webkit }[engine]).launch({
    headless: true,
    ...(engine === "chromium" && process.env.CALIBUGAN_CHROMIUM ? { executablePath: process.env.CALIBUGAN_CHROMIUM } : {}),
  });
  const page = await browser.newPage();
  page.on("pageerror", (error) => unexpected.push(error.name));
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin || request.method() !== "GET") unexpected.push("Unexpected request");
  });
  await page.goto(origin);
  const extract = (pdf) => page.evaluate(async (contents) => {
    const { extractOrder } = await import("/portal-extract.js");
    return extractOrder(new Blob([contents], { type: "application/pdf" }));
  }, pdf);
  const line = "The hearing on January 14, 2027 is reset to January 28, 2027.";
  const third = "All other provisions remain in effect.";
  const result = await extract(makePdf([line, null, third]));
  assert.deepEqual(result.pages, [{ number: 1, text: line }, { number: 2, text: "" }, { number: 3, text: third }], JSON.stringify(result));
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Page 2.*no readable text/);
  assert.ok(result.text.includes(line) && result.text.includes(third));
  assert.equal(await page.evaluate(() => Boolean(window.syntheticScriptRan)), false);
  const partial = await extract(makePdf(Array(41).fill(line)));
  assert.equal(partial.pages.length, 40);
  assert.match(partial.warnings.join(" "), /40 of 41/);
  const clipped = await extract(makePdf(Array(40).fill(Array(30).fill("Synthetic court order. ".repeat(3)).join("\n"))));
  assert.ok(clipped.text.length <= 60000 && clipped.text.length > 50000, JSON.stringify([clipped.text.length, clipped.warnings.slice(0, 2)]));
  assert.match(clipped.warnings.join(" "), /Text limit reached/);
  const broken = await extract("%PDF-1.7\nBroken private sentinel");
  assert.equal(broken.text, "");
  assert.ok(broken.warnings.length && !JSON.stringify(broken).includes("sentinel"));
  assert.equal(await page.evaluate(async (contents) => {
    const { extractOrder } = await import("/portal-extract.js");
    const controller = new AbortController();
    const reading = extractOrder(new Blob([contents], { type: "application/pdf" }), { signal: controller.signal });
    controller.abort();
    return reading.then(() => false, (error) => error.cancelled === true);
  }, makePdf([line])), true);
  for (const asset of assets) assert.ok(requested.includes(asset), asset);
  assert.deepEqual(unexpected, []);
  console.log(engine + " passed local PDF worker, partial scans, page and text limits, malformed inputs, cancellation and local-only transport.");
} finally {
  await browser?.close();
  server.close();
}
