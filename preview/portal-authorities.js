// No external traffic from this module. A matter-scoped service request
// retrieves a preselected edition. Search words never leave this view.
const editions = {
  rule13a: [
    "11/99055",
    "Rule 13-A · §§ 1–15 (2024)",
    "Historical edition. Read the February 2025 amendment to section 1 before relying on coverage.",
  ],
  amendment: [
    "11/98802",
    "Rule 13-A · amended § 1 (2025)",
    "Coverage amendment only. Confirm its publication and the type of proceeding.",
  ],
  portal: [
    "11/99262",
    "Supreme Court e-filing · §§ 1–8 (2025)",
    "Supreme Court transition only. Check the filing phase and exclusions.",
  ],
  video: [
    "11/101170",
    "Remote hearings · §§ 1–23, 48 (2025)",
    "Selected sections of the revised videoconferencing guidelines. Other requirements may apply.",
  ],
  commerce: [
    "2/3888",
    "R.A. 8792 · §§ 6–15 (2000)",
    "Historical legislation on electronic documents. Check later evidence rules.",
  ],
  authentication: [
    "1/69463",
    "Electronic Evidence Rule 5 · §§ 1–2 (quoted 2023)",
    "Rule text quoted in a decision. Check the underlying rule and later changes.",
  ],
  affidavits: [
    "1/66372",
    "Judicial affidavits · §§ 2(a), 10(a) (quoted 2020)",
    "Partial rule text quoted in a decision. Check omissions and later service rules.",
  ],
};

export function searchEditions(books, phrase) {
  const terms = [
    ...new Set(phrase.toLowerCase().trim().split(/\s+/).filter(Boolean)),
  ];
  if (!terms.length) return [];
  return books
    .flatMap(({ code, sections, title }) =>
      sections.flatMap(({ body, heading, section }) => {
        const titleText = title.toLowerCase(),
          headingText = heading.toLowerCase(),
          text = body.toLowerCase();
        const scores = terms.map((t) =>
          headingText.includes(t)
            ? 5
            : titleText.includes(t)
              ? 2
              : text.includes(t)
                ? 1
                : 0,
        );
        if (scores.includes(0)) return [];
        const index =
          terms.map((t) => text.indexOf(t)).find((i) => i >= 0) ?? 0;
        const start = Math.max(index - 58, 0),
          end = Math.min(start + 205, body.length);
        return [
          {
            code,
            section,
            score: scores.reduce((a, b) => a + b, 0),
            snippet:
              (start ? "…" : "") +
              body.slice(start, end) +
              (end < body.length ? "…" : ""),
          },
        ];
      }),
    )
    .sort((a, b) => b.score - a.score);
}

export function officialMarkup() {
  return `<details class="rs-official"><summary>Search official text</summary>
    <p class="rs-note">Philippine Supreme Court E-Library · selected editions only. Search runs here. The court receives no search words, draft or matter details from this lookup.</p>
    <button type="button" class="secondary" data-compare-sources>Compare official sources</button>
    <output role="status" class="rs-note" data-collection-status></output>
    <fieldset data-comparison hidden>
      <legend>Incoming orders and preparation</legend>
      <label>Research question<select data-question aria-label="Research question"></select></label>
      <p class="rs-note">These readings identify what to check. Counsel must decide whether a passage supports the matter.</p>
      <label>Or find words across editions<input type="search" data-across maxlength="120" autocomplete="off"></label>
      <output role="status" class="rs-note" data-reading-status></output>
      <div data-readings></div>
    </fieldset>
    <label>Official edition<select data-book aria-label="Official edition">
      ${Object.entries(editions)
        .map(
          ([code, [, name]]) =>
            '<option value="' + code + '">' + name + "</option>",
        )
        .join("")}
    </select></label>
    <p class="rs-note" data-coverage></p>
    <button type="button" class="secondary" data-fetch-book>Retrieve official text</button>
    <output role="status" class="rs-note" data-book-status></output>
    <div data-edition hidden>
      <label>Find words in this edition<input data-find type="search" maxlength="120" autocomplete="off"></label>
      <label>Section<select data-section></select></label>
      <output role="status" class="rs-note" data-matches></output>
      <div data-part>
        <p class="rs-note">List formatting is simplified. Check numbering, omitted context, later changes and applicability at the source.</p>
        <label>Retrieved section<textarea data-section-text rows="9" readonly></textarea></label>
        <button type="button" class="rs-text" data-selection>Use highlighted text</button>
        <form data-quote autocomplete="off">
          <label>Continuous quotation<textarea rows="4" name="quote" required minlength="16" maxlength="1200" spellcheck="false"></textarea></label>
          <label class="rs-check"><input type="checkbox" name="checked" required><span>I checked this passage and its context. Save it as a public reference within my workspace.</span></label>
          <button class="secondary" type="submit">Check and save quotation</button>
          <output role="status" class="rs-note"></output>
        </form>
      </div>
    </div>
  </details>`;
}

export function mountOfficial({
  get,
  call,
  action,
  feedback,
  here,
  caseId,
  reload,
  change,
  query,
}) {
  const select = get("[data-book]"),
    notice = get("[data-book-status]"),
    edition = get("[data-edition]"),
    part = get("[data-part]"),
    section = get("[data-section]"),
    area = get("[data-section-text]"),
    find = get("[data-find]"),
    form = get("[data-quote]"),
    field = form.elements.quote,
    attested = form.elements.checked,
    out = form.querySelector("output");
  let book,
    requestId = crypto.randomUUID();
  const reset = () => {
    book = null;
    edition.hidden = true;
    feedback(notice, "");
    area.value = "";
    field.value = "";
    attested.checked = false;
    find.value = "";
    get("[data-coverage]").textContent = editions[select.value][2];
  };
  reset();
  const update = () => {
    requestId = crypto.randomUUID();
    attested.checked = false;
    feedback(out, "");
    change();
  };
  field.addEventListener("input", update);
  const show = () => {
    const selected = book.sections.find(
      (v) => v.section === Number(section.value),
    );
    part.hidden = !selected;
    area.value = selected?.body || "";
    field.value = "";
    update();
    if (selected)
      feedback(
        out,
        "Highlight a passage above or enter 16–1,200 continuous characters.",
      );
  };
  function search() {
    const terms = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const visible = book.sections.filter((s) =>
      terms.every((t) => s.body.toLowerCase().includes(t)),
    );
    section.replaceChildren(
      ...visible.map(
        ({ section, heading }) =>
          new Option(section + " · " + heading, section),
      ),
    );
    feedback(
      get("[data-matches]"),
      visible.length
        ? visible.length +
            " of " +
            book.sections.length +
            " sections. Word matches do not establish legal support."
        : "No matching section in this edition.",
    );
    show();
  }
  select.onchange = () => {
    if (
      field.value &&
      !confirm("Clear the unsaved quotation and change editions?")
    ) {
      select.value = book.code;
      return;
    }
    reset();
    change();
  };
  section.onchange = () => {
    if (
      field.value &&
      !confirm("Clear the unsaved quotation and change sections?")
    ) {
      section.value = String(
        book.sections.find((s) => s.body === area.value)?.section,
      );
      return;
    }
    show();
  };
  find.oninput = () => {
    if (field.value) {
      feedback(
        out,
        "Save or clear this quotation before searching again.",
        true,
      );
      return;
    }
    search();
  };
  const compare = get("[data-compare-sources]"),
    collectionStatus = get("[data-collection-status]"),
    comparison = get("[data-comparison]"),
    across = get("[data-across]"),
    question = get("[data-question]"),
    readings = get("[data-readings]"),
    summary = get("[data-reading-status]");
  let library;
  function display(result, number, passage) {
    book = result;
    select.value = book.code;
    feedback(
      notice,
      book.title +
        " · " +
        book.edition +
        " · Retrieved " +
        new Date(book.retrievedAt).toLocaleString("en-PH", {
          timeZone: "Asia/Manila",
        }) +
        " Manila. ",
    );
    const link = document.createElement("a");
    link.textContent = "Read original";
    link.href =
      "https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/" +
      editions[book.code][0];
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    notice.append(link);
    get("[data-coverage]").textContent = [
      book.publication,
      book.treatment || editions[book.code][2],
      "Later treatment remains unverified.",
    ]
      .filter(Boolean)
      .join(" ");
    edition.hidden = false;
    search();
    if (number !== undefined) {
      section.value = String(number);
      show();
      const i = passage ? area.value.indexOf(passage) : -1;
      area.focus();
      if (i >= 0) area.setSelectionRange(i, i + passage.length);
      area.scrollIntoView({ block: "center" });
    }
  }
  function appendText(parent, tag, text, style = "rs-note") {
    const el = document.createElement(tag);
    el.className = style;
    el.textContent = text;
    parent.append(el);
    return el;
  }
  function compareResults() {
    readings.replaceChildren();
    const selected = library.questions[Number(question.value)];
    const term = across.value.trim();
    const hits = term
      ? searchEditions(library.editions, term)
      : selected.results;
    const gaps = term ? [] : selected.missing;
    if (!term) appendText(readings, "h3", selected.question, "");
    if (term)
      feedback(
        summary,
        hits.length
          ? hits.length +
              " keyword matches. These are leads only. Clear the search to return to the guided question."
          : "No match in the available selection. This does not rule out a relevant authority.",
      );
    else
      feedback(
        summary,
        (gaps.length
          ? "Incomplete comparison. Missing " +
            gaps
              .map((r) => editions[r.code][1] + " § " + r.section)
              .join(", ") +
            ". "
          : "") + selected.limit,
        gaps.length > 0,
      );
    const pageSize = 5;
    function render(start) {
      const rows = hits.slice(start, start + pageSize);
      let first;
      for (const hit of rows) {
        const source = library.editions.find((b) => b.code === hit.code);
        const article = document.createElement("article");
        appendText(
          article,
          "p",
          source.title + " · § " + hit.section + " · " + source.edition,
          "rs-meta",
        );
        if (hit.why) appendText(article, "p", hit.why);
        appendText(article, "blockquote", hit.passage || hit.snippet, "");
        const open = appendText(
          article,
          "button",
          "Inspect section " + hit.section,
          "rs-text",
        );
        open.type = "button";
        first ??= open;
        open.onclick = () => {
          if (
            field.value &&
            !confirm("Clear the unsaved quotation and inspect another section?")
          )
            return;
          reset();
          display(source, hit.section, hit.passage);
        };
        readings.append(article);
      }
      if (start > 0) first?.focus();
      if (start + pageSize < hits.length) {
        const more = appendText(
          readings,
          "button",
          "Show more matches",
          "rs-text",
        );
        more.type = "button";
        more.onclick = () => {
          more.remove();
          render(start + pageSize);
        };
      }
    }
    render(0);
  }
  question.onchange = () => {
    across.value = "";
    compareResults();
  };
  across.oninput = compareResults;
  compare.onclick = () => {
    const previous = question.value;
    comparison.hidden = true;
    readings.replaceChildren();
    library = null;
    action(
      collectionStatus,
      async (signal) => {
        const result = await call("library", { caseId }, signal);
        if (!here() || signal.aborted) return;
        if (
          !result?.editions?.length ||
          !result.questions?.length ||
          !Array.isArray(result.unavailable) ||
          result.editions.length + result.unavailable.length !==
            Object.keys(editions).length ||
          new Set(
            [...result.editions, ...result.unavailable].map((b) => b.code),
          ).size !== Object.keys(editions).length ||
          [...result.editions, ...result.unavailable].some(
            (b) => !Object.hasOwn(editions, b.code),
          ) ||
          result.editions.some((b) => !b.sections?.length) ||
          result.questions.some(
            (q) =>
              !Array.isArray(q.missing) ||
              !Array.isArray(q.results) ||
              q.results.some(
                (r) =>
                  !r.passage ||
                  !result.editions
                    .find((b) => b.code === r.code)
                    ?.sections.find((s) => s.section === r.section)
                    ?.body.includes(r.passage),
              ),
          )
        )
          throw Error(
            "The comparison is incomplete. Retry or inspect an original.",
          );
        library = result;
        question.replaceChildren(
          ...result.questions.map(
            (q, i) => new Option(q.label || q.question, i),
          ),
        );
        if (previous && result.questions[Number(previous)])
          question.value = previous;
        feedback(
          collectionStatus,
          result.unavailable.length
            ? "Partial results. " +
                result.unavailable
                  .map((v) => v.title + " — " + v.reason)
                  .join(". ") +
                ". Retry before relying on this comparison."
            : result.editions.length +
                " editions checked. Read the limits and the full text. Later treatment remains unverified.",
          result.unavailable.length > 0,
        );
        comparison.hidden = false;
        compareResults();
      },
      true,
    );
  };
  get("[data-fetch-book]").onclick = () => {
    if (
      field.value &&
      !confirm("Clear the unsaved quotation and retrieve the edition again?")
    )
      return;
    reset();
    change();
    action(
      notice,
      async (signal) => {
        const code = select.value;
        const result = await call("official", { caseId, code }, signal);
        if (!here() || signal.aborted) return;
        if (result?.code !== code || !result.sections?.length)
          throw Error("The edition was incomplete. Check the original.");
        display(result);
      },
      true,
    );
  };
  get("[data-selection]").onclick = () => {
    const quote = area.value
      .slice(area.selectionStart, area.selectionEnd)
      .trim();
    if (quote.length < 16 || quote.length > 1200)
      return feedback(
        out,
        "Highlight 16–1,200 characters in the retrieved section.",
        true,
      );
    field.value = quote;
    update();
    field.focus();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const quote = field.value.trim();
    if (
      !book ||
      !area.value.includes(quote) ||
      quote.length < 16 ||
      !attested.checked
    )
      return feedback(
        out,
        "Check an exact, continuous quotation against the displayed section.",
        true,
      );
    const args = {
      caseId,
      id: requestId,
      code: book.code,
      version: book.version,
      section: Number(section.value),
      quote,
      confirmed: true,
    };
    action(out, async (signal) => {
      await call("capture", args, signal);
      if (!here()) return;
      field.value = "";
      update();
      query.value = "";
      await reload();
      if (here())
        feedback(
          out,
          "Quotation checked against this edition and saved. Assess its relevance separately.",
        );
    });
  };
}
