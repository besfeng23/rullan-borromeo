# Reading an order on the attorney’s device

The reader uses the existing text layer of a PDF. It proposes text for the lawyer to check against the original. It cannot establish the legal effect of an order, detect every missing page or read handwriting and images.

## Access and evidence

The caller must first verify the current matter, attorney, scope, clean scan for those exact bytes and authority to read the original. Use the protected transfer and its whole-file digest check. Do not pass a raw upload, link or legacy file without current scan evidence. Recheck eligibility at the server before saving a proposal or decision.

Call `extractOrder(blob, { signal })` from `preview/portal-extract.js`. The returned `pages` array holds one-based page numbers and plain text. Use those page numbers to locate the proposed passage in the original. The combined `text` omits page labels so artificial wording cannot enter a quotation. Each warning must remain visible. Render the output strictly as text. Abort a pending read on session or matter changes and ignore late results. A cancelled call rejects with `cancelled: true`.

Scans may include only a readable footer, hidden text or a faulty OCR layer. Two-column text may arrive out of order. Check the original even when no warning appears. If a page has no text, a warning identifies that page. If more evidence is needed, transcribe the relevant passage manually and record its page. A password-protected, unavailable or malformed document produces no trusted evidence.

## Runtime limits and privacy

- Maximum 25 MiB, 40 pages, 60,000 combined characters, 15,000 text items per page and a 20-second reading budget.
- Pages with hidden controls or undecodable glyphs are omitted and flagged. When a page would exceed the text budget, that page and all remaining pages are omitted and flagged.
- The browser loads the locked Mozilla PDF.js reader and worker from the same site on demand. The worker has its own response policy prohibiting new scripts, nested workers and network connections. The reader never executes document actions or opens embedded links. It does not render documents, load remote fonts, submit files to a model or retain them in browser storage.
- The build copies unmodified PDF.js modules and the Apache 2.0 license into the deployment. The reader and worker must be updated together.

## Checks

Run `npm run build` and `node --test test/portal-extract.test.mjs`. The browser suite uses the same Playwright installation as the other browser checks. Run `node scripts/portal-extract-browser.mjs` with `CALIBUGAN_QA_BROWSER` set to each of `chromium` and `webkit`.

The browser suite serves generated PDFs and the built assets on loopback with the portal and worker policies read from `vercel.json`. It checks text extraction with an image-only middle page, page and text limits, cancellation, malformed data, an ignored PDF open action and local asset requests. This test does not verify a hosted scanner, production access or the accuracy of a particular order.
