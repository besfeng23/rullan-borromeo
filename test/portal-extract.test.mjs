import test from "node:test";
import assert from "node:assert/strict";
import { extractOrder } from "../preview/portal-extract.js";

test("the reader accepts neither external URLs nor non-PDF originals", async () => {
  for (const source of [null, "https://invalid.example/file.pdf", new Blob(["%PDF-"], { type: "image/png" })]) {
    const result = await extractOrder(source);
    assert.equal(result.text, "");
    assert.deepEqual(result.pages, []);
    assert.match(result.warnings.join(" "), /transcribe/);
  }
});

test("empty, oversized and invalid files fail before any worker or network use", async () => {
  const pdf = (data) => new Blob([data], { type: "application/pdf" });
  const oversized = pdf(new Uint8Array(25 * 1024 * 1024 + 1));
  oversized.arrayBuffer = () => assert.fail("Oversized input must not be read");
  for (const source of [pdf(""), oversized, pdf("Wrong signature, confidential text")]) {
    const result = await extractOrder(source);
    assert.equal(result.text, "");
    assert.deepEqual(result.pages, []);
    assert.ok(result.warnings.length && !result.warnings.join(" ").includes("confidential"));
  }
});

test("a cancelled session cannot return document evidence", async () => {
  const file = new Blob(["%PDF-"], { type: "application/pdf" });
  await assert.rejects(extractOrder(file, { signal: AbortSignal.abort() }), { cancelled: true });
  const controller = new AbortController();
  const active = extractOrder(file, { signal: controller.signal });
  controller.abort();
  await assert.rejects(active, { cancelled: true });
});
