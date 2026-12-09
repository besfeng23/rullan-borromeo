// No external traffic from this module. A matter-scoped service request
// retrieves a preselected edition. Search words never leave this view.
export function officialMarkup() {
  return `<details class="rs-official"><summary>Search official text</summary>
    <p class="rs-note">Philippine Supreme Court E-Library · selected editions only. Search runs here. The court receives no search words, draft or matter details from this lookup.</p>
    <label>Official edition<select data-book>
      <option value="rule13a">Rule 13-A · sections 1–15 (2024)</option>
      <option value="commerce">R.A. 8792 · sections 6–15 (2000)</option>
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
    get("[data-coverage]").innerHTML =
      select.value === "rule13a"
        ? '26 November 2024 text. The Court later <a rel="noopener noreferrer" target="_blank" href="https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/98802">expanded coverage</a>. Check later issuances before relying on this edition.'
        : "14 June 2000 text on electronic documents and evidence. Check later rules on authentication and evidence. Later treatment has not been verified.";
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
        book = result;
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
          code === "rule13a"
            ? "https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/99055"
            : "https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/2/3888";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        notice.append(link);
        edition.hidden = false;
        search();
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
