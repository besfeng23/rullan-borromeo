// The two reviewed routes are constants. No browser URL, query, identity,
// draft or client-provided quotation is sent to the source website.
import { Problem, requireThat, digest, value } from "./common.mjs";

const base = "https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/";
const books = {
  rule13a: {
    title: "Rule 13-A · A.M. No. 19-10-20-SC",
    identity: "[ A.M. No. 19-10-20-SC, November 26, 2024 ]",
    edition: "2024-11-26",
    url: base + "11/99055",
    heading: "SECTION",
    first: 1,
    pin: "3d246a902ec2bf9baea910f8820bfa6eba5ac69e58159792065a7b5762a03bbe",
  },
  commerce: {
    title: "Republic Act No. 8792 · Electronic Commerce Act",
    identity: "[ REPUBLIC ACT NO. 8792, June 14, 2000 ]",
    edition: "2000-06-14",
    url: base + "2/3888",
    heading: "SEC.",
    first: 6,
    pin: "8799173ee3f68c54a11a65fa7868a055264b0082a9e6df61691a91f3bc0f198c",
  },
};
const maxBytes = 256 * 1024;
const changed =
  "The E-Library edition or layout changed. Check the original before using a quotation.";
const cache = new Map(); // Fixed public text only. Never store queries or matter records.
export function ensureActive(signal) {
  requireThat(
    !signal?.aborted,
    409,
    "Request stopped. Check saved records before retrying.",
  );
}
const lookup = (code) => {
  requireThat(
    typeof code === "string" && Object.hasOwn(books, code),
    400,
    "Select a supported official edition.",
  );
  return books[code];
};
export function parseOfficial(code, html) {
  const book = lookup(code);
  const normalized = html.replace(/\r\n?/g, "\n");
  const start = book.heading + " " + book.first + ".",
    stop = book.heading + " 16.";
  const i = normalized.indexOf(start),
    j = normalized.indexOf(stop);
  const segment = normalized.slice(i, j);
  requireThat(
    i > 0 &&
      j > i &&
      normalized.slice(0, i).includes(book.identity) &&
      normalized.lastIndexOf(start) === i &&
      normalized.lastIndexOf(stop) === j &&
      digest(segment) === book.pin,
    409,
    changed,
  );
  // Only strip known markup AFTER checking the complete selected fragment.
  // No site-controlled script, link, tag, markup or instruction is rendered.
  const cleaned = segment
    .replace(/<\/?(?:span|i|b)\b[^>]*>/gi, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/[\u00ad]/g, "")
    .replace(/\s+/g, " ")
    .replace(/ CHAPTER III .*$/, "")
    .trim();
  const parts = cleaned.split(/(?=\b(?:SECTION|SEC\.) \d+\.)/);
  requireThat(
    parts.length === 16 - book.first &&
      parts.every((t, n) =>
        t.startsWith(book.heading + " " + (n + book.first) + "."),
      ),
    409,
    changed,
  );
  return {
    code,
    title: book.title,
    edition: book.edition,
    url: book.url,
    jurisdiction: "Philippines",
    version: book.pin,
    sections: parts.map((body, n) => ({
      section: book.first + n,
      body,
      heading: body
        .replace(/^(?:SECTION|SEC\.) \d+\. /, "")
        .split(/\. [–-]/)[0]
        .slice(0, 180),
    })),
  };
}
export async function retrieveOfficial(
  code,
  { send = globalThis.fetch, signal } = {},
) {
  const book = lookup(code);
  ensureActive(signal);
  const cached = send === globalThis.fetch && cache.get(code);
  if (cached && Date.now() - cached.time < 600000) return cached.result;
  const timeout = AbortSignal.timeout(15000);
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await send(book.url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Accept: "text/html" },
      signal: abort,
    });
    if (
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== book.url) ||
      !/^text\/html(?:;|$)/i.test(response.headers.get("content-type") || "") ||
      Number(response.headers.get("content-length")) > maxBytes
    ) {
      await response.body?.cancel();
      throw Error();
    }
    let total = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      if ((total += chunk.length) > maxBytes || abort.aborted) throw Error();
      chunks.push(chunk);
    }
    if (abort.aborted) throw Error();
    const result = {
      ...parseOfficial(
        code,
        new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
      ),
      retrievedAt: new Date().toISOString(),
    };
    if (send === globalThis.fetch)
      cache.set(code, { time: Date.now(), result });
    return result;
  } catch (e) {
    ensureActive(signal);
    if (e instanceof Problem) throw e;
    throw new Problem(
      503,
      "The selected E-Library text could not be retrieved. No quotation was verified. Retry or inspect the official page.",
    );
  }
}
export function checkedRecord(book, { version, section, quote }) {
  requireThat(
    version === book.version,
    409,
    "This edition has changed. Retrieve the text again.",
  );
  const part = book.sections.find((p) => p.section === section);
  const body = value(quote, 1200, 16);
  requireThat(
    part?.body.includes(body),
    400,
    "The quotation must be one continuous passage in the selected section.",
  );
  return {
    kind: "authority",
    sectionText: part.body,
    title: book.title,
    url: book.url,
    body,
    locator:
      "Philippines · sec. " +
      section +
      " · edition " +
      book.edition +
      " · text " +
      book.version,
  };
}
export function officialBook(item) {
  return Object.keys(books).find((code) => books[code].url === item.url);
}
export function recheckRecord(book, source) {
  const section = Number(
    source.locator?.match(/^Philippines · sec\. (\d+) · edition /)?.[1],
  );
  const checked = checkedRecord(book, {
    version: book.version,
    section,
    quote: source.body,
  });
  requireThat(
    ["body", "locator", "title", "url", "kind"].every(
      (k) => source[k] === checked[k],
    ),
    409,
    "The selected source details no longer match the official edition. Retrieve the text again.",
  );
  return checked.sectionText;
}
