// Only pass the exact Blob returned by the protected, integrity-checked transfer
// for the selected clean original. No URLs, document rendering or remote OCR.
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 40;
const MAX_TEXT = 60000;
const MAX_ITEMS = 15000;
const TIMEOUT_MS = 20000;
const empty = (warning) => ({ text: "", pages: [], warnings: [warning] });
const cancelled = () => Object.assign(new Error("Document reading cancelled."), { cancelled: true });
const unavailable = () => empty("Text could not be read safely. Check the original and enter the relevant passage manually.");

// Read bounded chunks instead of materialising an unbounded text-layer array.
// Discard an entire problematic page rather than quoting a fragment of a date.
async function pageText(page, remaining) {
  const reader = page.streamTextContent({ disableNormalization: true }).getReader();
  let count = 0, text = "", done = false;
  try {
    while (!done) {
      const chunk = await reader.read();
      done = chunk.done;
      if (done) break;
      for (const item of chunk.value.items) {
        if (++count > MAX_ITEMS) return { warning: "too many text fragments to inspect" };
        if (typeof item.str !== "string") continue;
        if (item.str.length + text.length + (item.hasEOL ? 1 : 0) > remaining) {
          return { warning: "text limit reached", overflow: true };
        }
        // Prevent bidirectional controls, undecodable glyphs and invisible
        // controls from turning the displayed evidence into a different quote.
        if (/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFFFD]/u.test(item.str)) {
          return { warning: "text includes hidden or unreadable characters" };
        }
        text += item.str + (item.hasEOL ? "\n" : "");
      }
    }
    text = text.trim();
    if (!text) return { warning: "no readable text, possibly an image or blank page" };
    if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 16) {
      return { text, warning: "very little text recovered, check for scanned content" };
    }
    return { text };
  } finally {
    if (!done) reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readPages(doc, stopped) {
  if (await doc.getPermissions() !== null) {
    return empty("This PDF is protected. Ask for an authorised, readable original.");
  }
  const warnings = [], pages = [];
  if (!Number.isSafeInteger(doc.numPages) || doc.numPages < 1) return unavailable();
  if (doc.numPages > MAX_PAGES) {
    warnings.push(`Only the first ${MAX_PAGES} of ${doc.numPages} pages were considered. Review the remaining pages manually.`);
  }
  let remaining = MAX_TEXT;
  for (let number = 1; number <= Math.min(doc.numPages, MAX_PAGES); number++) {
    if (stopped()) throw cancelled();
    let page, result;
    try {
      page = await doc.getPage(number);
      result = await pageText(page, remaining);
    } catch {
      result = { warning: "text could not be read" };
    } finally {
      page?.cleanup();
    }
    if (result.overflow) {
      warnings.push(`Text limit reached. Review page ${number} and all later pages manually.`);
      break;
    }
    if (result.warning) warnings.push(`Page ${number} — ${result.warning}. Review the original.`);
    const text = result.text || "";
    pages.push({ number, text });
    remaining -= text.length + 2;
  }
  return { text: pages.map((page) => page.text).join("\n\n").trim(), pages, warnings };
}

export async function extractOrder(file, { signal } = {}) {
  if (signal?.aborted) throw cancelled();
  if (!(file instanceof Blob) || file.type !== "application/pdf") {
    return empty("Only text-based PDFs can be read here. Check the original and transcribe the passage manually.");
  }
  if (!file.size || file.size > MAX_BYTES) return empty("A readable PDF of up to 25 MiB is required.");
  let port, worker, task, timer, abort, stopped = false;
  const interrupt = new Promise((resolve, reject) => {
    abort = () => reject(cancelled());
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => resolve(empty("Reading timed out. Check the original and transcribe the passage manually.")), TIMEOUT_MS);
  });
  async function read() {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (stopped || bytes.length !== file.size || String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") {
      return unavailable();
    }
    const pdf = await import("./assets/pdf-reader.js");
    if (stopped) throw cancelled();
    // Supply an explicit worker port. If workers are blocked, fail closed
    // instead of falling back to parsing an untrusted PDF on the UI thread.
    port = new Worker(new URL("./assets/pdf-worker.js", import.meta.url), { type: "module" });
    const failed = new Promise((resolve) => {
      port.onerror = port.onmessageerror = () => resolve(unavailable());
    });
    worker = new pdf.PDFWorker({ port, verbosity: pdf.VerbosityLevel.ERRORS });
    task = pdf.getDocument({
      data: bytes, worker, verbosity: pdf.VerbosityLevel.ERRORS,
      disableAutoFetch: true, disableRange: true, disableStream: true,
      disableFontFace: true, useSystemFonts: false, useWorkerFetch: false,
      disableWorkerRendering: true, isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false, enableXfa: false, useWasm: false,
      stopAtErrors: true, maxImageSize: 0,
    });
    return Promise.race([failed, task.promise.then((doc) => readPages(doc, () => stopped))]);
  }
  try {
    return await Promise.race([interrupt, read()]);
  } catch (error) {
    if (signal?.aborted || error?.cancelled) throw cancelled();
    if (error?.name === "PasswordException") return empty("This PDF is protected. Ask for an authorised, readable original.");
    return unavailable();
  } finally {
    stopped = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    task?.destroy().catch(() => {});
    worker?.destroy();
    port?.terminate();
  }
}
