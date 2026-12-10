// The reviewed routes are constants. No browser URL, query, identity,
// draft or client-provided quotation is sent to the source website.
import { questionReadings } from "./authority-questions.mjs";
import { Problem, requireThat, digest, value } from "./common.mjs";

const base = "https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/";
const books = {
  rule13a: {
    title: "Rule 13-A · A.M. No. 19-10-20-SC",
    identity: "[ A.M. No. 19-10-20-SC, November 26, 2024 ]",
    edition: "2024-11-26",
    publication:
      "The resolution specifies 1 December 2024 after publication. Publication date unverified.",
    treatment:
      "Historical coverage. A.M. No. 25-01-13-SC amended section 1. Check the later coverage clause.",
    url: base + "11/99055",
    heading: "SECTION",
    first: 1,
    pin: "3d246a902ec2bf9baea910f8820bfa6eba5ac69e58159792065a7b5762a03bbe",
  },
  commerce: {
    title: "Republic Act No. 8792 · Electronic Commerce Act",
    identity: "[ REPUBLIC ACT NO. 8792, June 14, 2000 ]",
    edition: "2000-06-14",
    publication:
      "96 Official Gazette 7675 (27 November 2000). Effect upon qualifying publication. First publication date unverified.",
    treatment:
      "Check later evidence rules. Electronic form alone does not establish authenticity.",
    url: base + "2/3888",
    heading: "SEC.",
    first: 6,
    pin: "8799173ee3f68c54a11a65fa7868a055264b0082a9e6df61691a91f3bc0f198c",
  },

  amendment: {
    title: "Rule 13-A amendment · A.M. No. 25-01-13-SC",
    identity: "[ A.M. No. 25-01-13-SC, February 04, 2025 ]",
    edition: "2025-02-04",
    url: base + "11/98802",
    ranges: [
      [1, 1, "SECTION 1.</b><i> Coverage.", " (Amendments underscored)"],
    ],
    publication:
      "Publication date unverified. The amendment specifies effect after publication in the Official Gazette or two newspapers of general circulation.",
    treatment:
      "Replaces the earlier coverage clause only. Check the proceeding and publication before applying it.",
    pin: "eda208263906d5e62c31104ff95101e3fc350d660c8ab0323065fd43daf7522f",
  },
  portal: {
    title: "Supreme Court electronic filing transition · A.M. No. 25-05-16-SC",
    identity: "[ A.M. No. 25-05-16-SC, July 01, 2025 ]",
    edition: "2025-07-01",
    url: base + "11/99262",
    ranges: [
      [
        1,
        8,
        "Section 1.</b> <i>Transition",
        '<br><br></p><table width="100%" border=',
      ],
    ],
    publication:
      "Section 8 specifies 1 July 2025 after publication and website posting. Those dates remain unverified.",
    treatment:
      "Supreme Court transition provisions only. Check the phase, filing type, exclusions and subsequent issuances.",
    pin: "b56a7eb91d72b8255f7f956f7f9d71f5abb37b4857ed8bbfd864b9865300065f",
  },
  video: {
    title: "Videoconferencing guidelines · A.M. No. 24-11-02-SC",
    identity: "[ A.M. No. 24-11-02-SC, November 04, 2025 ]",
    edition: "2025-11-04",
    url: base + "11/101170",
    ranges: [
      [1, 23, "Section 1.</b> <i>Policy", "Section 24</strong>."],
      [48, 48, "Section 48. </b><i>Effectivity", "<br><br></p><hr align="],
    ],
    publication:
      "Section 48 specifies 16 February 2026 following website posting. Posting dates unverified.",
    treatment:
      "Sections 24–47 are outside this selection. Check special proceedings, exceptions and location requirements separately.",
    pin: "4b1c2aad1695c4ac2a91b162cde904cd58858a56c4fbd2eedd49372e04a5d946",
  },
  authentication: {
    title: "Electronic Evidence Rule 5 · quoted in G.R. No. 259868, n. 69",
    identity: "[ G.R. No. 259868, November 13, 2023 ]",
    edition: "2023-11-13",
    url: base + "1/69463",
    ranges: [
      [
        1,
        2,
        "Section 1.</i> <i>Burden of proving authenticity.",
        '</blockquote><sup style="COLOR: RGB(255, 0, 0);">[70]',
      ],
    ],
    publication:
      "949 Phil. 191. Decision date shown. Underlying rule publication and effectivity not checked.",
    treatment:
      "Manis Shipping, footnote 69, quotes A.M. No. 01-7-01-SC, Rule 5. This is an extract, not a statement of the holding.",
    pin: "6e532760428f33fc58b043f468f1b3faa93df8c4289babb40fa417e1085fd7c8",
  },
  affidavits: {
    title: "Judicial Affidavit Rule · quoted in G.R. No. 227457",
    identity: "[ G.R. No. 227457, June 22, 2020 ]",
    edition: "2020-06-22",
    url: base + "1/66372",
    ranges: [
      [
        2,
        2,
        "Section 2. <i>Submission of Judicial Affidavits",
        " (Emphases supplied)",
      ],
      [
        10,
        10,
        "Section 10. <i>Effect of Non-Compliance",
        " (Emphasis and underscoring supplied)",
      ],
    ],
    publication:
      "874 Phil. 782. Decision date shown. Underlying rule publication and effectivity not checked.",
    treatment:
      "Say quotes only parts of sections 2(a) and 10(a). Check omissions, intervening service rules and the order. No conclusion on the holding.",
    pin: "1a31c7024009deaa83f50c71efeb182c80abf48fc28ccf9a6b7315ed48fb2042",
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
  // The original two fragment pins are retained so saved references continue
  // to verify. New pins cover the identity through the final reviewed boundary,
  // including any intervening text omitted from the displayed excerpts.
  const identity = normalized.indexOf(book.identity);
  requireThat(
    identity >= 0 && normalized.lastIndexOf(book.identity) === identity,
    409,
    changed,
  );
  const ranges = book.ranges ?? [
    [
      book.first,
      15,
      book.heading + " " + book.first + ".",
      book.heading + " 16.",
    ],
  ];
  let cursor = identity;
  const extracts = ranges.map(([first, last, start, stop]) => {
    const i = normalized.indexOf(start, cursor),
      j = normalized.indexOf(stop, i);
    requireThat(
      i > cursor &&
        j > i &&
        (book.ranges ||
          (normalized.lastIndexOf(start) === i &&
            normalized.lastIndexOf(stop) === j)),
      409,
      changed,
    );
    cursor = j + stop.length;
    return { first, last, fragment: normalized.slice(i, j) };
  });
  const pinned = book.ranges
    ? normalized.slice(identity, cursor)
    : extracts[0].fragment;
  requireThat(digest(pinned) === book.pin, 409, changed);
  // The court's markup is never sent to the browser.
  const sections = extracts.flatMap(({ first, last, fragment }) => {
    let cleaned = fragment
      .replace(
        book.ranges
          ? /<\/?(?:span|i|b|strong|em|u)\b[^>]*>/gi
          : /<\/?(?:span|i|b)\b[^>]*>/gi,
        "",
      )
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/[\u00ad]/g, "")
      .replace(/\s+/g, " ")
      .replace(/ CHAPTER III .*$/, "")
      .trim();
    if (code === "video")
      cleaned = cleaned.replace(" PART 2 COMMON PROVISIONS ", " ");
    const parts = cleaned.split(
      book.ranges
        ? /(?=\b(?:SECTION|Section) \d+\.)/
        : /(?=\b(?:SECTION|SEC\.) \d+\.)/,
    );
    requireThat(
      parts.length === last - first + 1 &&
        parts.every((t, n) =>
          t.startsWith(
            (book.heading ?? (code === "amendment" ? "SECTION" : "Section")) +
              " " +
              (first + n) +
              ".",
          ),
        ),
      409,
      changed,
    );
    return parts.map((body, n) => ({
      section: first + n,
      body,
      heading: body
        .replace(/^(?:SECTION|Section|SEC\.) \d+\. /, "")
        .split(/\. [–—-]| \(a\) /)[0]
        .slice(0, 180),
    }));
  });
  return {
    code,
    title: book.title,
    edition: book.edition,
    url: book.url,
    jurisdiction: "Philippines",
    version: book.pin,
    publication: book.publication,
    treatment: book.treatment,
    sections,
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
// Every comparison fetches the same fixed set, independent of the question,
// user, matter and local search. A failed refresh never falls back to expired text.
export async function retrieveLibrary(options = {}) {
  ensureActive(options.signal);
  const codes = Object.keys(books);
  const results = await Promise.allSettled(
    codes.map((code) => retrieveOfficial(code, options)),
  );
  ensureActive(options.signal);
  const editions = [],
    unavailable = [];
  for (const [i, result] of results.entries()) {
    const code = codes[i];
    if (result.status === "fulfilled") editions.push(result.value);
    else
      unavailable.push({
        code,
        title: books[code].title,
        reason:
          result.reason?.status === 409
            ? "Edition changed"
            : "Source unavailable",
      });
  }
  requireThat(
    editions.length > 0,
    503,
    "No official edition could be checked. Retry the lookup or inspect the originals.",
  );
  return { editions, unavailable, questions: questionReadings(editions) };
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
      book.version +
      (book.retrievedAt ? " · read " + book.retrievedAt : ""),
  };
}
export function officialBook(item) {
  return Object.keys(books).find((code) => books[code].url === item.url);
}
export function recheckRecord(book, source) {
  const section = Number(
    source.locator?.match(/^Philippines · sec\. (\d+) · edition /)?.[1],
  );
  // The stored locator records the verification read when saved. A later
  // verification read can have a new timestamp, but never a different version.
  const retrievedAt = source.locator?.match(
    / · read (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)$/,
  )?.[1];
  if (retrievedAt)
    requireThat(
      Number.isFinite(Date.parse(retrievedAt)) &&
        new Date(retrievedAt).toISOString() === retrievedAt,
      409,
      "Check the retrieval time on this source.",
    );
  const checked = checkedRecord(
    { ...book, retrievedAt },
    {
      version: book.version,
      section,
      quote: source.body,
    },
  );
  requireThat(
    ["body", "locator", "title", "url", "kind"].every(
      (k) => source[k] === checked[k],
    ),
    409,
    "The selected source details no longer match the official edition. Retrieve the text again.",
  );
  return checked.sectionText;
}
