// Caller supplies the exact, scan-eligible Blob from protected transfer.
// Neither a URL nor a filename from the document is a resource location.
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 40;
const MAX_TEXT = 60000;
const MAX_ITEMS = 15000;
const MAX_PIXELS = 3600000;
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFFFD]/u;
const empty = (warning) => ({ text: "", pages: [], warnings: [warning] });
const cancelled = () => Object.assign(new Error("Document reading cancelled."), { cancelled: true });
const unavailable = () =>
  empty("Text could not be read safely. Check the original and enter the relevant passage manually.");
const protectedPdf = () => empty("This PDF is protected. Ask for an authorised, readable original.");

// Keep the standard fonts statically scoped even if an original names a URL.
class LocalFonts {
  async fetch({ kind, filename }) {
    if (
      kind !== "standardFontDataUrl" ||
      !/^(?:LiberationSans-(?:Regular|Bold|Italic|BoldItalic)\.ttf|Foxit(?:(?:Fixed|Serif)(?:Bold|Italic|BoldItalic)?|Symbol|Dingbats)\.pfb)$/.test(
        filename,
      )
    )
      throw Error();
    const response = await fetch(new URL("./assets/pdf-fonts/" + filename, import.meta.url), {
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
    });
    if (!response.ok) throw Error();
    return new Uint8Array(await response.arrayBuffer());
  }
}

// Bound scratch canvases as well as the final raster. PDF.js may create
// temporary images for masks, transparency groups and downsampling.
class BoundedCanvases {
  pixels = 0;
  getNoAlphaContext(canvas) {
    return canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  }
  create(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 0;
    const pair = { canvas, context: canvas.getContext("2d") };
    this.reset(pair, width, height);
    return pair;
  }
  reset({ canvas }, width, height) {
    const extra = width * height - canvas.width * canvas.height;
    if (
      ![width, height].every((v) => Number.isSafeInteger(v) && v > 0 && v <= 8192) ||
      this.pixels + extra > 16000000
    )
      throw Error();
    this.pixels += extra;
    canvas.width = width;
    canvas.height = height;
  }
  destroy(pair) {
    this.pixels -= pair.canvas.width * pair.canvas.height;
    pair.canvas.width = pair.canvas.height = 0;
    pair.canvas = pair.context = null;
  }
}

async function pageText(page, remaining, pdf) {
  const reader = page.streamTextContent({ disableNormalization: true }).getReader();
  let count = 0,
    text = "",
    done = false,
    body = false;
  const viewport = page.getViewport({ scale: 1 });
  try {
    while (!done) {
      const chunk = await reader.read();
      done = chunk.done;
      if (done) break;
      for (const item of chunk.value.items) {
        if (++count > MAX_ITEMS) return { warning: "too many text fragments to inspect" };
        if (typeof item.str !== "string") continue;
        if (item.str.length + text.length + (item.hasEOL ? 1 : 0) > remaining) return { overflow: true };
        if (HIDDEN.test(item.str)) return { warning: "text includes hidden or unreadable characters" };
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        if (
          x >= 0 &&
          x <= viewport.width &&
          y >= viewport.height * 0.055 &&
          y <= viewport.height * 0.84 &&
          /[\p{L}\p{N}]/u.test(item.str)
        )
          body = true;
        text += item.str + (item.hasEOL ? "\n" : "");
      }
    }
    text = text.trim();
    if (!text) return { warning: "no readable text, possibly an image or blank page" };
    if (!body) return { text, warning: "only a margin, header or footer may have been read" };
    if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 16)
      return { text, warning: "too little readable text to compare automatically" };
    // In the text pass, the image decoder budget is zero. Encountering an
    // image normally raises an error. Some optimized paint ops survive, so
    // detect those too. Only the selected preview can decode page rasters.
    try {
      const { fnArray } = await page.getOperatorList({ annotationMode: pdf.AnnotationMode.DISABLE });
      const imageOps = Object.entries(pdf.OPS)
        .filter(([key]) => /^paint.*Image/.test(key))
        .map(([, num]) => num);
      if (
        !fnArray.includes(pdf.OPS.showText) ||
        fnArray.length > 40000 ||
        fnArray.some((op) => imageOps.includes(op) || op === pdf.OPS.setTextRenderingMode)
      )
        throw Error();
    } catch {
      return {
        text,
        warning: "images, hidden text or unsupported content may make this text layer incomplete",
      };
    }
    return { text };
  } finally {
    if (!done) reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readPages(doc, pdf, stopped, errors) {
  const warnings = [],
    pages = [];
  if (doc.numPages > MAX_PAGES)
    warnings.push(
      `Only the first ${MAX_PAGES} of ${doc.numPages} pages were considered. Review the remaining pages manually.`,
    );
  let remaining = MAX_TEXT;
  for (let number = 1; number <= Math.min(doc.numPages, MAX_PAGES); number++) {
    if (stopped()) throw cancelled();
    let page, result;
    try {
      const before = errors();
      page = await doc.getPage(number);
      result = await pageText(page, remaining, pdf);
      if (errors() !== before && !result.warning)
        result.warning = "incomplete page content needs manual comparison";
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
    pages.push({ number, text, ...(result.warning ? { warning: result.warning } : {}) });
    remaining -= text.length + 2;
  }
  // Do not bridge a missing page or use a partial text layer to suggest a
  // change. Counsel can select one checked passage in the page comparison.
  const text = warnings.length
    ? ""
    : pages
        .map((page) => page.text)
        .join("\n\n")
        .trim();
  return { text, pages, warnings };
}

async function withPdf(file, { signal, number } = {}) {
  if (signal?.aborted) throw cancelled();
  if (!(file instanceof Blob) || file.type !== "application/pdf")
    return empty("Choose a PDF. For other originals, verify and transcribe the passage manually.");
  if (!file.size || file.size > MAX_BYTES) return empty("A readable PDF of up to 25 MiB is required.");
  let port,
    worker,
    task,
    render,
    timer,
    abort,
    stopped = false;
  const interrupt = new Promise((resolve, reject) => {
    abort = () => reject(cancelled());
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(
      () => resolve(empty("Reading timed out. Check the original and transcribe the passage manually.")),
      20000,
    );
  });
  async function read() {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (stopped || bytes.length !== file.size || String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-")
      return unavailable();
    const pdf = await import("./assets/pdf-reader.js");
    if (stopped) throw cancelled();
    port = new Worker(new URL("./assets/pdf-worker.js", import.meta.url), { type: "module" });
    // A failed operator stream in the pinned reader can resolve to a partial
    // list before the rejection propagates. Count the error envelope only.
    // Never retain, log or display worker exception details.
    let errors = 0;
    port.addEventListener("message", ({ data }) => {
      if (data?.stream && data?.reason) errors++;
    });
    const failed = new Promise((resolve) => {
      port.onerror = port.onmessageerror = () => resolve(unavailable());
    });
    worker = new pdf.PDFWorker({ port, verbosity: pdf.VerbosityLevel.ERRORS });
    task = pdf.getDocument({
      data: bytes,
      worker,
      verbosity: pdf.VerbosityLevel.ERRORS,
      disableAutoFetch: true,
      disableRange: true,
      disableStream: true,
      disableFontFace: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      disableWorkerRendering: true,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      enableXfa: false,
      useWasm: false,
      stopAtErrors: true,
      maxImageSize: number ? 12000000 : 0,
      CanvasFactory: BoundedCanvases,
      BinaryDataFactory: LocalFonts,
    });
    return Promise.race([
      failed,
      task.promise.then(async (doc) => {
        if ((await doc.getPermissions()) !== null) return protectedPdf();
        if (stopped || !Number.isSafeInteger(doc.numPages) || doc.numPages < 1) return unavailable();
        if (!number)
          return readPages(
            doc,
            pdf,
            () => stopped,
            () => errors,
          );
        if (!Number.isSafeInteger(number) || number < 1 || number > Math.min(MAX_PAGES, doc.numPages))
          return unavailable();
        const page = await doc.getPage(number),
          base = page.getViewport({ scale: 1 });
        const scale = Math.min(
          2.5,
          2600 / Math.max(base.width, base.height),
          Math.sqrt(MAX_PIXELS / (base.width * base.height)),
        );
        if (stopped || !Number.isFinite(scale) || scale <= 0) return unavailable();
        const viewport = page.getViewport({ scale }),
          canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        if (!canvas.width || !canvas.height || canvas.width * canvas.height > MAX_PIXELS)
          return unavailable();
        render = page.render({
          canvas,
          viewport,
          annotationMode: pdf.AnnotationMode.DISABLE,
          background: "#fff",
        });
        await render.promise;
        render = null;
        if (errors || stopped) {
          canvas.width = canvas.height = 0;
          return unavailable();
        }
        return { canvas };
      }),
    ]);
  }
  try {
    return await Promise.race([interrupt, read()]);
  } catch (error) {
    if (signal?.aborted || error?.cancelled) throw cancelled();
    if (error?.name === "PasswordException") return protectedPdf();
    return unavailable();
  } finally {
    stopped = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    render?.cancel();
    task?.destroy().catch(() => {});
    worker?.destroy();
    port?.terminate();
  }
}

export const extractOrder = (file, { signal } = {}) => withPdf(file, { signal });

async function recognize(canvas, signal) {
  const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png || png.size > 12 * 1024 * 1024) throw Error();
  const data = await png.arrayBuffer();
  if (signal.aborted) throw cancelled();
  const worker = new Worker(new URL("./assets/order-ocr.js", import.meta.url));
  let timer, abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(cancelled());
      signal.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => reject(Error()), 45000);
      worker.onerror = worker.onmessageerror = () => reject(Error());
      worker.onmessage = ({ data: result }) => {
        const { text, confidence } = result || {};
        if (
          typeof text !== "string" ||
          text.replace(/[^\p{L}\p{N}]/gu, "").length < 8 ||
          text.length > 16000 ||
          HIDDEN.test(text) ||
          !Number.isInteger(confidence) ||
          confidence < 45 ||
          confidence > 100
        )
          return reject(Error());
        resolve({ text, confidence });
      };
      worker.postMessage(data, [data]);
    });
  } finally {
    worker.terminate();
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

// A new page selection invalidates the previous job. An access failure
// removes the preview and tells the parent to clear any derived form data.
export function mountPageCheck(node, { file, result, signal, current, authorize, onUnavailable, onPassage }) {
  node.replaceChildren();
  if (!result.pages.length || signal?.aborted || !current()) return;
  node.innerHTML =
    '<div class="page-proof"><h3>Check against the original</h3>' +
    '<p class="rv-sub">A text layer can omit words or entire directions. Review every page. The preview excludes annotations and may omit unsupported content.</p>' +
    '<label>PDF page<select data-page></select></label><div class="page-tools"><button type="button" class="secondary" data-preview>Show page</button>' +
    '<button type="button" class="secondary" data-zoom hidden>Enlarge</button><button type="button" class="secondary" data-stop hidden>Cancel reading</button></div>' +
    '<div class="page-view" hidden tabindex="0" role="region" aria-label="Original PDF page preview"></div>' +
    '<button type="button" data-ocr class="secondary" hidden>Read scanned text</button>' +
    '<span role="status" class="rv-sub" data-state></span>' +
    '<label hidden data-copy><span>Page text</span><textarea rows="6" readonly spellcheck="false"></textarea></label>' +
    '<button type="button" class="secondary" data-use hidden>Use selected passage</button></div>';
  const box = node.firstElementChild,
    find = (q) => box.querySelector(q),
    select = find("[data-page]"),
    preview = find("[data-preview]"),
    zoom = find("[data-zoom]"),
    stop = find("[data-stop]"),
    view = find(".page-view"),
    ocr = find("[data-ocr]"),
    status = find("[data-state]"),
    label = find("[data-copy]"),
    area = find("textarea"),
    use = find("[data-use]");
  for (const p of result.pages)
    select.add(new Option("Page " + p.number + (p.warning ? " · Check manually" : ""), String(p.number)));
  select.value = String((result.pages.find((p) => p.warning) || result.pages[0]).number);
  let job,
    source = "",
    last = "",
    lowConfidence = false;
  const valid = () => box.isConnected && !signal?.aborted && current();
  const clear = () => {
    job?.abort();
    job = null;
    const canvas = view.querySelector("canvas");
    lowConfidence = false;
    if (canvas) canvas.width = canvas.height = 0;
    view.replaceChildren();
    view.classList.remove("enlarged");
    zoom.textContent = "Enlarge";
    view.hidden = zoom.hidden = stop.hidden = ocr.hidden = label.hidden = use.hidden = true;
    preview.disabled = ocr.disabled = use.disabled = false;
    area.value = "";
    source = "";
    last = "";
  };
  signal?.addEventListener(
    "abort",
    () => {
      clear();
      box.remove();
    },
    { once: true },
  );
  function reset() {
    clear();
    const p = result.pages[select.selectedIndex];
    status.textContent = p.warning
      ? "Page " + p.number + " — " + p.warning + ". Compare it or transcribe manually."
      : "Show the page to inspect its wording.";
  }
  select.onchange = stop.onclick = reset;
  zoom.onclick = () => {
    zoom.textContent = view.classList.toggle("enlarged") ? "Fit page" : "Enlarge";
    view.scrollTo(0, 0);
  };
  function display(text, kind, message) {
    last = status.textContent = message;
    area.value = text;
    source = kind;
    label.hidden = use.hidden = !text;
    label.firstElementChild.textContent =
      kind === "ocr" ? "Scanned text · verify every word" : "PDF text layer · verify every word";
    use.textContent = text.length > 3000 ? "Use selected passage" : "Use page or selection";
  }
  async function run(kind) {
    if (!valid() || job) return;
    const control = (job = new AbortController()),
      active = () => valid() && job === control && !control.signal.aborted;
    const p = result.pages[select.selectedIndex];
    // Capture a specific selection before awaiting access revalidation.
    const selection =
      kind === "use"
        ? area.value.slice(area.selectionStart, area.selectionEnd).trim() || area.value.trim()
        : "";
    const check = async () => {
      let ok = false;
      try {
        if (active()) ok = (await authorize()) === true;
      } catch {}
      if (!active()) return false;
      if (!ok) {
        clear();
        box.remove();
        onUnavailable();
        return false;
      }
      return true;
    };
    stop.hidden = false;
    preview.disabled = ocr.disabled = use.disabled = true;
    status.textContent = "Checking current access…";
    try {
      if (!(await check())) return;
      if (kind === "preview") {
        status.textContent = "Preparing the page on this device…";
        const { canvas } = await withPdf(file, { number: p.number, signal: control.signal });
        if (!canvas) throw Error();
        if (!(await check())) return;
        canvas.setAttribute("aria-label", "PDF page " + p.number);
        view.replaceChildren(canvas);
        view.hidden = zoom.hidden = ocr.hidden = false;
        display(
          p.text,
          "layer",
          (p.warning ? "This page may be incomplete. " : "") +
            "Compare the page with its text. For scans, read printed English on this device. Handwriting needs transcription.",
        );
      } else if (kind === "ocr") {
        status.textContent = "Reading printed English on this device…";
        const { text, confidence } = await recognize(view.firstElementChild, control.signal);
        if (!(await check())) return;
        lowConfidence = confidence < 75;
        display(
          text,
          "ocr",
          (lowConfidence ? "Low-confidence reading. Check for omissions and misread characters. " : "") +
            "Select the relevant lines. Verify names, numbers and dates before using them.",
        );
      } else {
        const text = selection;
        if (!text || text.length > 3000) {
          status.textContent = "Select a passage of 1 to 3,000 characters.";
          area.focus();
          return;
        }
        const warning =
          source === "ocr"
            ? "Page " +
              p.number +
              " used on-device English OCR. " +
              (lowConfidence ? "Low confidence. " : "") +
              "Verify the exact wording against the original."
            : p.warning
              ? "Page " + p.number + " has a partial text layer. Verify the exact wording."
              : "";
        if ((await onPassage({ text, number: p.number, warning })) === false) {
          status.textContent = last;
          return;
        }
        if (active()) status.textContent = "Passage transferred for review. Correct any differences below.";
      }
    } catch {
      if (!active()) return;
      if (kind === "ocr")
        display(
          "",
          "ocr",
          "No reliable scan result. Check the original and transcribe the passage manually.",
        );
      else if (kind === "preview") {
        clear();
        status.textContent =
          "Preview unavailable. Check the downloaded original and transcribe the passage manually.";
      } else status.textContent = "Passage could not be applied. Check the original and try again.";
    } finally {
      if (active()) {
        job = null;
        stop.hidden = true;
        preview.disabled = ocr.disabled = use.disabled = false;
      }
    }
  }
  preview.onclick = () => {
    reset();
    run("preview");
  };
  ocr.onclick = () => run("ocr");
  use.onclick = () => run("use");
  reset();
}
