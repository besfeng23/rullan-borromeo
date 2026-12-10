import { officialMarkup, mountOfficial } from "./portal-authorities.js";
import {
  assistedMarkup,
  showDisclosure,
  draftBody,
  changedPassages,
  insertEvidence,
} from "./portal-revisions.js";
// The editor and search term exist only for the lifetime of this authenticated
// view. The server creates the immutable references section at save time.
const labels = {
  order: "Reviewed passage",
  matter: "Matter excerpt",
  authority: "Public authority",
  template: "Approved template",
};
const escape = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const exactLink = (url) =>
  /^https:\/\/(?:elibrary\.judiciary\.gov\.ph|sc\.judiciary\.gov\.ph|www\.officialgazette\.gov\.ph)\/[A-Za-z0-9_./%~-]+$/.test(
    url,
  );
const external = (url, label) =>
  '<a rel="noopener noreferrer" target="_blank" href="' +
  escape(url) +
  '">' +
  escape(label) +
  "</a>";
const day = (value) =>
  new Date(value).toLocaleDateString("en-PH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Manila",
  });
const library = "https://elibrary.judiciary.gov.ph/";
const normalize = (term) =>
  term.toLocaleLowerCase("en-PH").normalize("NFD").replace(/\p{M}/gu, "");
export function searchCollection(items, query) {
  const terms = [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
  return items
    .map((item) => {
      const title = normalize(item.title),
        locator = normalize(item.locator),
        body = normalize(item.body);
      const scores = terms.map((t) =>
        title.includes(t)
          ? 4
          : locator.includes(t)
            ? 2
            : body.includes(t)
              ? 1
              : 0,
      );
      return {
        item,
        score: scores.includes(0) ? -1 : scores.reduce((n, v) => n + v, 0),
      };
    })
    .filter((hit) => hit.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.item);
}
export function citationAppendix(items, claims = []) {
  return items.length
    ? "\n\nSources and template" +
        items
          .map(
            (r, i) =>
              "\n\n[" +
              (i + 1) +
              "] " +
              r.title +
              " — " +
              r.locator +
              (r.kind === "template"
                ? "\nApproved template"
                : "\n“" + r.body + "”") +
              (r.url ? "\n" + r.url : "") +
              (r.kind !== "authority"
                ? ""
                : claims.some((c) => c.id === r.id && c.confirmed)
                  ? "\nCounsel’s stated proposition — " +
                    claims.find((c) => c.id === r.id && c.confirmed).proposition
                  : "\nTopic only. Counsel has not confirmed a proposition.") +
              "\nRecord " +
              r.id,
          )
          .join("")
    : "";
}

// Build from the authenticated matter projection only. Do not infer dates
// or turn an incomplete register into an assertion that nothing is pending.
export function preparationOutline(current, detail) {
  const rows = (detail.work || [])
    .filter((row) => row.case_id === current.id && row.state !== "done")
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const parts = [
    "Preparation notes · " + current.file_ref,
    current.title,
    "Current brief\n" + current.summary,
    "Open work and dates",
  ];
  if (Number(detail.work_count) > detail.work?.length)
    parts.push(
      "Partial register. Check the complete docket before relying on this outline.",
    );
  if (!rows.length) parts.push("No open items in the loaded docket.");
  for (const row of rows.slice(0, 8)) {
    parts.push(
      (row.state === "confirmed"
        ? "Confirmed"
        : row.state === "proposed"
          ? "Proposed, verify"
          : "Open") +
        " · " +
        (row.due || "No date recorded") +
        " · " +
        row.label +
        "\nSource — " +
        row.source,
    );
  }
  if (rows.length > 8)
    parts.push(
      "Only the first eight open items are shown. Review the remaining docket separately.",
    );
  parts.push(
    "Questions for counsel\nWhich facts or dates still need verification?\nWhich instructions or drafts need revision?",
    "Before release\nCheck the complete source documents and later changes. Record the decision and next owner separately.",
  );
  return parts.join("\n\n");
}

export async function mountResearch(
  root,
  {
    call,
    caseId,
    detail,
    saveDraft,
    assist,
    refresh,
    frame,
    incomplete = false,
    current: isCurrent = () => true,
  },
) {
  const current = detail?.cases?.find((row) => row.id === caseId);
  if (!current || current.stage !== "engaged") {
    root.textContent =
      "Research and drafting are available after engagement is approved.";
    return;
  }
  const block = document.createElement("section");
  block.className = "matter-research";
  block.setAttribute("aria-label", "Research and drafting");
  root.replaceChildren(block);
  const here = () =>
    block.isConnected && block.parentNode === root && isCurrent();
  const drafts = (detail.entries || []).filter(
    (r) => r.kind === "draft" && r.case_id === caseId,
  );
  let controller;
  const canAssist = Boolean(assist && frame && !incomplete);
  const activeWork = (detail.work || []).filter(
    (r) =>
      r.case_id === caseId &&
      !["done", "closed", "cancelled", "canceled"].includes(r.state),
  );
  block.innerHTML = `
    <button type="button" data-stop hidden class="rs-text">Stop lookup</button>
    <div class="rs-layout">
      <section aria-label="Private collection">
        <h2>Sources</h2>
        ${officialMarkup()}
        <h3>Private collection</h3>
        <p class="rs-note">Search saved items and up to 12 recent reviewed passages from available originals. Check current law and the full text at the source.</p>
        <nav aria-label="Open official research sites">${external(library + "caseindex", "Case index")}${external(library + "thebookshelf/11", "Rules of Court")}${external(library + "thebookshelf/2", "Republic Acts")}</nav>
        <label>Search collection<input type="search" autocomplete="off" maxlength="120" placeholder="Title, passage or reference" data-query></label>
        <details class="rs-add"><summary>Add a source or template</summary>
          <form autocomplete="off" data-add>
            <label>Save as<select name="kind"><option value="matter">Excerpt for this matter</option><option value="authority">Reusable public authority</option><option value="template">Reusable firm template</option></select></label>
            <p class="rs-note" data-purpose></p>
            <label>Title<input name="title" required maxlength="160"></label>
            <label><span data-ref>Page or paragraph</span><input name="locator" required maxlength="180"></label>
            <label data-url hidden>Official source URL<input name="url" type="url" maxlength="600" disabled placeholder="https://elibrary.judiciary.gov.ph/…"></label>
            <label><span data-copy>Exact passage</span><textarea name="body" rows="5" required maxlength="1200" spellcheck="false"></textarea></label>
            <label class="rs-check"><input type="checkbox" name="confirmed" required><span data-attestation></span></label>
            <button class="secondary" type="submit">Save to collection</button>
            <output class="rs-note" role="status"></output>
          </form>
        </details>
        <div class="rs-feedback"><output role="status" class="rs-note" data-count>Checking your collection…</output><button data-reload type="button" class="rs-text">Refresh sources</button></div>
        <div data-results></div>
      </section>
      <section aria-label="Private writing">
        <h2>Working draft</h2>
        <p class="rs-note">Only you can see this draft. Save before leaving. Nothing is sent to the client.</p>
        <output class="rs-note" role="status" data-state></output>
        ${incomplete ? '<p class="rs-error">This matter is incomplete. Review the full record before saving a preparation draft.</p>' : ""}
        ${canAssist ? assistedMarkup(activeWork, escape) : ""}
        <form autocomplete="off" data-draft>
          <details data-revise ${drafts.length ? "" : "hidden"}><summary>Compare or revise a saved draft</summary>
            <label>Prior draft<select data-parent><option value="">New draft</option>${drafts.map((r) => '<option value="' + escape(r.id) + '">' + escape(r.title) + " · " + escape(day(r.created_at)) + "</option>").join("")}</select></label>
            <p class="rs-note">Selecting a prior draft links this revision to it. The earlier draft stays intact. Review and reattach current references separately.</p>
            <div data-baseline hidden>
              <button class="rs-text" type="button" data-copy-prior>Start with earlier text</button>
              <details><summary>Read previous draft and references</summary><pre data-earlier></pre></details>
              <button class="rs-text" type="button" data-compare>Compare passages</button>
              <output data-difference role="status" class="rs-note"></output>
            </div>
          </details>
          <label>Draft title<input name="title" required maxlength="160" placeholder="For counsel’s review"></label>
          <label>Draft text<textarea name="body" required rows="10" maxlength="10000" spellcheck="false" placeholder="Set out the issue, the supporting record and the points still to verify."></textarea></label>
          <div class="rs-actions"><button class="rs-text" type="button" data-outline>Build preparation outline</button><button class="rs-text" type="button" data-brief>Insert matter summary</button></div>
          <div data-lines></div>
          <div data-propositions></div>
          <button class="rs-text" type="button" data-ground hidden>Build cited preparation note</button>
          <p data-link-note hidden class="rs-note">A cited order links this draft to its recorded docket date so later changes can flag it for review.</p>
          <label data-reconcile class="rs-check" hidden><input type="checkbox"><span>References or propositions changed after drafting. I checked the text and removed unsupported claims.</span></label>
          <label data-write-check class="rs-check" hidden><input type="checkbox"><span>I checked the assisted writing against the full sources, removed unsupported claims and marked unresolved questions.</span></label>
          <details data-preview hidden><summary>Review appended references</summary><pre></pre></details>
          <p class="rs-note" data-limit></p>
          <button type="submit" class="primary">Save private draft</button>
          <output role="status" class="rs-note"></output>
        </form>
      </section>
    </div>`;
  const get = (selector) => block.querySelector(selector),
    add = get("[data-add]"),
    draft = get("[data-draft]"),
    results = get("[data-results]");
  const query = get("[data-query]"),
    count = get("[data-count]"),
    msg = draft.querySelector(":scope > output"),
    addMsg = add.querySelector("output");
  let offset = 0,
    items = [],
    selected = [],
    saveId = crypto.randomUUID(),
    addId = crypto.randomUUID(),
    locked = false,
    loaded = false;
  let inserted, assistedBinding, assistedSave, disclosure, suggestion;
  const reviewCheck = get("[data-write-check] input");
  function clearSuggestion(message = "") {
    if (!canAssist) return;
    disclosure = suggestion = null;
    get("[data-disclosure]").hidden = get("[data-suggestion]").hidden = true;
    get("[data-allow]").checked = false;
    get("[data-eligible]").hidden = true;
    for (const selector of ["[data-material]", "[data-prose]", "[data-cited]"])
      get(selector).replaceChildren();
    feedback(get("[data-write-status]"), message);
  }
  const ids = () => selected.map((item) => item.id);
  const binding = () => JSON.stringify([ids(), claims()]);
  const parent = get("[data-parent]"),
    prior = () => drafts.find((d) => d.id === parent.value);
  const change = () => {
    const dirty = Boolean(
      draft.elements.body.value ||
      draft.elements.title.value ||
      selected.length ||
      parent.value ||
      add.elements.title.value ||
      add.elements.locator.value ||
      add.elements.url.value ||
      add.elements.body.value ||
      get("[data-quote] [name=quote]").value,
    );
    if (dirty) block.dataset.unsaved = "true";
    else delete block.dataset.unsaved;
    get("[data-state]").textContent = dirty
      ? "Unsaved work in this view. Save before leaving."
      : "";
  };
  const claims = () =>
    Array.from(block.querySelectorAll("[data-prop]"))
      .map((el) => ({
        id: el.dataset.prop,
        proposition: el.querySelector("input[type=text]").value.trim(),
        confirmed: el.querySelector("[type=checkbox]").checked,
      }))
      .filter((row) => row.proposition || row.confirmed);
  function legalLinks() {
    const known = claims();
    get("[data-propositions]").innerHTML = selected
      .filter((r) => r.kind === "authority")
      .map((r) => {
        const saved = known.find((v) => v.id === r.id);
        return (
          '<fieldset data-prop="' +
          escape(r.id) +
          '"><legend>' +
          escape(r.title) +
          '</legend><p class="rs-note">Leave empty for a topic reference. A matching passage alone does not establish legal support.</p><label>Proposition supported by this passage<input type="text" maxlength="380" value="' +
          escape(saved?.proposition) +
          '"></label><label class="rs-check"><input type="checkbox" ' +
          (saved?.confirmed ? "checked" : "") +
          "><span>I checked this proposition against the full authority, its scope and later treatment.</span></label></fieldset>"
        );
      })
      .join("");
  }
  function validLinks() {
    if (claims().some((c) => !c.proposition || !c.confirmed)) {
      feedback(
        msg,
        "Confirm the proposition against its authority, or clear both fields for a topic reference.",
        true,
      );
      return false;
    }
    return true;
  }
  get("[data-propositions]").oninput = (e) => {
    if (e.target.type === "text")
      e.target.closest("fieldset").querySelector("[type=checkbox]").checked =
        false;
  };
  parent.onchange = () => {
    get("[data-baseline]").hidden = !prior();
    get("[data-earlier]").textContent = prior()?.body || "";
    edited();
  };
  get("[data-copy-prior]").onclick = () => {
    if (!prior()) return;
    if (draft.elements.body.value.trim())
      return feedback(
        msg,
        "Keep or save the current text before starting from a previous draft.",
        true,
      );
    draft.elements.title.value = prior().title;
    append(draftBody(prior().body));
    feedback(
      msg,
      "Copied the earlier text. Recheck all claims, references and changed facts before saving.",
    );
  };
  get("[data-compare]").onclick = () => {
    if (!prior()) return;
    const diff = changedPassages(
        draftBody(prior().body),
        draft.elements.body.value,
      ),
      out = get("[data-difference]");
    out.innerHTML = diff.length
      ? diff
          .map(
            (r) =>
              "<strong>" + r.kind + "</strong><p>" + escape(r.text) + "</p>",
          )
          .join("")
      : "No changed paragraphs in the draft body. Review references separately.";
  };
  get("[data-ground]").onclick = () => {
    if (!validLinks() || !loaded || !selected.length) return;
    if ((inserted && inserted !== binding()) || !get("[data-reconcile]").hidden)
      return feedback(
        msg,
        "Review the earlier note before adding evidence again.",
        true,
      );
    if (!append(insertEvidence(current, selected, claims()))) return;
    inserted = binding();
    if (!draft.elements.title.value)
      draft.elements.title.value = (
        "Preparation note · " + current.file_ref
      ).slice(0, 160);
    feedback(
      msg,
      "Check the draft against its sources. Unresolved questions still need counsel’s review.",
    );
  };
  function feedback(output, text, bad = false) {
    output.textContent = text;
    output.classList.toggle("rs-error", bad);
  }
  function purpose() {
    const kind = add.elements.kind.value,
      template = kind === "template",
      publicText = kind === "authority";
    get("[data-purpose]").textContent = template
      ? "Available in your other matters within this workspace. Use {{matter}} for the title and {{reference}} for the file number. Omit client details."
      : publicText
        ? "Manual entry for other editions. Calibugan does not check quotations from these links. For supported editions use Search official text. Omit private annotations."
        : "Visible only in this matter. Identify the original document and the precise location of the passage.";
    get("[data-ref]").textContent = template
      ? "Firm approval reference and version"
      : "Source and page or paragraph";
    get("[data-copy]").textContent = template
      ? "Template text"
      : "Exact passage";
    get("[data-url]").hidden = !publicText;
    add.elements.url.disabled = !publicText;
    add.elements.url.required = publicText;
    add.elements.body.maxLength = template ? 4000 : 1200;
    get("[data-attestation]").textContent = template
      ? "I am authorised to record this version as approved by the firm."
      : publicText
        ? "I checked this quotation against the public source and approve reuse."
        : "I checked the saved passage against the original.";
    add.elements.confirmed.checked = false;
  }
  add.elements.kind.addEventListener("change", purpose);
  purpose();
  add.addEventListener("input", (e) => {
    if (e.target !== add.elements.confirmed)
      add.elements.confirmed.checked = false;
    addId = crypto.randomUUID();
    feedback(addMsg, "");
    change();
  });
  function updateDraft() {
    change();
    get("[data-ground]").hidden = !selected.some((r) => r.kind !== "template");
    const appendix =
        citationAppendix(selected, claims()) +
        (prior() ? "\n\nRevision of draft " + prior().id : ""),
      size = Array.from(draft.elements.body.value.trim() + appendix).length;
    get("[data-link-note]").hidden = !selected.some((r) => r.kind === "order");
    get("[data-preview]").hidden = !selected.length && !prior();
    get("[data-preview] pre").textContent = appendix.trim();
    get("[data-lines]").innerHTML = selected
      .map(
        (r, i) =>
          '<div class="rs-ref"><span>[' +
          (i + 1) +
          "] " +
          escape(r.title) +
          '</span><button type="button" class="rs-text" data-remove="' +
          i +
          '" aria-label="Remove reference ' +
          (i + 1) +
          '">Remove</button></div>',
      )
      .join("");
    get("[data-limit]").textContent =
      size.toLocaleString("en-PH") +
      " of 10,000 characters including references.";
    get("[data-limit]").classList.toggle("rs-error", size > 10000);
    draft.querySelector('[type="submit"]').disabled =
      size > 10000 || locked || incomplete || (!loaded && selected.length > 0);
  }
  function edited(e) {
    if (!draft.elements.body.value.trim())
      inserted = assistedBinding = assistedSave = null;
    if (
      (disclosure || suggestion) &&
      (disclosure || suggestion).binding !== binding()
    )
      clearSuggestion("References changed. Review the material again.");
    get("[data-write-check]").hidden = !assistedBinding;
    if (e?.target !== reviewCheck) reviewCheck.checked = false;
    const needsReview = Boolean(inserted && binding() !== inserted);
    get("[data-reconcile]").hidden = !needsReview || Boolean(assistedBinding);
    if (!needsReview || e?.target !== get("[data-reconcile] input"))
      get("[data-reconcile] input").checked = false;
    get("[data-difference]").replaceChildren();
    saveId = crypto.randomUUID();
    feedback(msg, "");
    updateDraft();
  }
  draft.addEventListener("input", edited);
  function append(text) {
    const field = draft.elements.body;
    const value = field.value + (field.value ? "\n\n" : "") + text;
    if (value.length > 10000) {
      feedback(msg, "That addition would exceed the draft limit.", true);
      return false;
    }
    field.value = value;
    edited();
    field.focus();
    return true;
  }
  get("[data-brief]").onclick = () => append(current.summary);
  get("[data-outline]").onclick = () => {
    if (!append(preparationOutline(current, detail))) return;
    if (!draft.elements.title.value)
      draft.elements.title.value = (
        "Preparation notes · " + current.file_ref
      ).slice(0, 160);
    feedback(
      msg,
      "Outline added from the loaded brief and docket. Review it before saving.",
    );
  };
  get("[data-lines]").onclick = (e) => {
    const button = e.target.closest("[data-remove]");
    if (!button || locked) return;
    const [removed] = selected.splice(Number(button.dataset.remove), 1);
    legalLinks();
    edited();
    render();
    if (removed.kind === "template")
      feedback(msg, "The reference was removed. The draft text is unchanged.");
  };
  function render() {
    if (!loaded) return;
    const rows = searchCollection(items, query.value);
    feedback(
      count,
      items.length
        ? rows.length + " of " + items.length + " saved"
        : "No sources saved yet.",
    );
    if (offset >= rows.length) offset = 0;
    results.innerHTML = rows
      .slice(offset, offset + 6)
      .map((r) => {
        const chosen = ids().includes(r.id),
          template = r.kind === "template";
        const link =
          r.kind === "authority" && exactLink(r.url)
            ? external(r.url, "Open original")
            : "";
        return `<article data-item="${escape(r.id)}">
        <p class="rs-meta">${escape(labels[r.kind])} · ${escape(day(r.createdAt))}</p>
        <h3>${escape(r.title)}</h3>
        ${r.kind === "authority" ? '<p class="rs-note">' + (r.locator.startsWith("Philippines · sec.") ? "Saving a new citation requires an edition and quotation check. Later treatment unverified." : "Manually recorded. Calibugan has not checked this quotation.") + "</p>" : ""}<p class="rs-note">${escape(r.locator)}</p>
        <details><summary>Read ${template ? "template" : "passage"}</summary>
          <blockquote>${escape(r.body)}</blockquote>
          ${r.assist && r.kind === "authority" ? '<label class="rs-check"><input type="checkbox" data-consent><span>I authorise Google Gemini to inspect only the public passage above for this request.</span></label><button type="button" class="secondary" data-highlight>Highlight a passage with Gemini</button><output role="status" class="rs-note"></output>' : ""}
          <div class="rs-meta">Record ${escape(r.id)}</div>
          ${r.kind === "order" ? "" : '<button type="button" class="rs-text" data-retire>Retire from collection</button>'}
        </details>
        <div class="rs-actions"><button type="button" class="secondary" data-cite ${chosen ? "disabled" : ""}>${chosen ? "Attached" : template ? "Use template" : "Attach citation"}</button>${link}</div>
      </article>`;
      })
      .join("");
    if (rows.length > 6)
      results.insertAdjacentHTML(
        "beforeend",
        '<div class="rs-feedback"><button type="button" class="rs-text" data-page="-6" ' +
          (!offset ? "disabled" : "") +
          ">Previous</button><span>" +
          (offset + 1) +
          "–" +
          Math.min(rows.length, offset + 6) +
          " of " +
          rows.length +
          '</span><button type="button" class="rs-text" data-page="6" ' +
          (offset + 6 >= rows.length ? "disabled" : "") +
          ">Next</button></div>",
      );
    if (!rows.length)
      results.textContent = items.length
        ? "No saved item matches all search terms."
        : "Add a checked passage or an approved template to begin.";
  }
  async function reload() {
    try {
      const data = await call("list", { caseId });
      if (!here()) return;
      if (!Array.isArray(data?.items)) throw Error();
      if (disclosure || suggestion)
        clearSuggestion(
          "Collection refreshed. Check the selected material again.",
        );
      items = data.items;
      loaded = true;
      render();
      if (selected.some((r) => !items.some((item) => item.id === r.id))) {
        feedback(
          msg,
          "A reference is no longer available. Remove it before saving.",
          true,
        );
      }
    } catch {
      if (!here()) return;
      loaded = false;
      clearSuggestion();
      results.replaceChildren();
      feedback(
        count,
        "Collection unavailable. Refresh before relying on these sources.",
        true,
      );
    }
    updateDraft();
  }
  const stop = get("[data-stop]");
  stop.onclick = () => {
    controller?.abort();
    stop.disabled = true;
    stop.textContent = "Stopping…";
  };
  const observer = new MutationObserver(() => {
    if (!here()) {
      controller?.abort();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { subtree: true, childList: true });
  async function action(output, callback, cancellable = false) {
    if (locked || !here()) return;
    locked = true;
    controller = new AbortController();
    block.setAttribute("aria-busy", "true");
    const controls = [
      ...block.querySelectorAll(
        "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)",
      ),
    ];
    for (const field of controls) field.disabled = true;
    if (cancellable) {
      stop.hidden = false;
      stop.disabled = false;
      stop.textContent = "Stop lookup";
    }
    feedback(output, "Checking…");
    try {
      await callback(controller.signal);
    } catch (e) {
      if (here())
        feedback(
          output,
          controller.signal.aborted
            ? "Lookup stopped. No selection was added."
            : e.message ||
                "The request could not be verified. Refresh and check before retrying.",
          true,
        );
    } finally {
      if (here()) {
        locked = false;
        stop.hidden = true;
        controller = null;
        block.removeAttribute("aria-busy");
        for (const field of controls) field.disabled = false;
        purposeAfterAction();
        updateDraft();
      }
    }
  }
  function purposeAfterAction() {
    add.elements.url.disabled = add.elements.kind.value !== "authority";
  }
  query.oninput = () => {
    offset = 0;
    render();
  };
  get("[data-reload]").onclick = () => action(count, reload);
  add.onsubmit = (e) => {
    e.preventDefault();
    const payload = {
      ...Object.fromEntries(new FormData(add)),
      id: addId,
      caseId,
      confirmed: add.elements.confirmed.checked,
    };
    action(addMsg, async () => {
      await call("add", payload);
      if (!here()) return;
      add.reset();
      addId = crypto.randomUUID();
      purpose();
      get(".rs-add").open = false;
      query.value = "";
      offset = 0;
      feedback(addMsg, "");
      await reload();
      if (here() && loaded)
        feedback(count, "Saved to your private collection.");
    });
  };
  results.onclick = async (e) => {
    const step = e.target.closest("[data-page]");
    if (step && !locked) {
      offset += Number(step.dataset.page);
      render();
      results.tabIndex = -1;
      results.focus();
      results.scrollTop = 0;
      return;
    }
    const row = e.target.closest("[data-item]");
    if (!row || locked) return;
    const r = items.find((x) => x.id === row.dataset.item);
    if (!r) return;
    if (e.target.closest("[data-cite]") && !ids().includes(r.id)) {
      if (selected.length >= 6) {
        feedback(count, "A draft can reference up to six items.", true);
        return;
      }
      if (r.kind === "template") {
        if (selected.some((x) => x.kind === "template")) {
          feedback(
            count,
            "Remove the previous template reference first.",
            true,
          );
          return;
        }
        if (
          !append(
            r.body.replace(/\{\{(matter|reference)\}\}/g, (_, key) =>
              key === "matter" ? current.title : current.file_ref,
            ),
          )
        )
          return;
        if (!draft.elements.title.value) draft.elements.title.value = r.title;
      }
      selected.push(r);
      legalLinks();
      edited();
      render();
      feedback(
        count,
        "Attached to the draft as reference [" + selected.length + "].",
      );
      return;
    }
    if (e.target.closest("[data-retire]")) {
      if (ids().includes(r.id)) {
        feedback(count, "Remove this reference from your draft first.", true);
        return;
      }
      if (
        !window.confirm(
          "Retire this item from " +
            (r.kind === "matter" ? "this matter" : "your reusable collection") +
            "? Existing saved drafts retain their references.",
        )
      )
        return;
      await action(count, async () => {
        await call("retire", { caseId, id: r.id, confirmed: true });
        if (here()) await reload();
      });
    }
    if (e.target.closest("[data-highlight]")) {
      const consent = row.querySelector("[data-consent]"),
        out = row.querySelector("output");
      if (!consent.checked) {
        feedback(out, "Confirm permission for this request first.", true);
        return;
      }
      consent.checked = false;
      await action(
        out,
        async (signal) => {
          const answer = await call(
            "assist",
            {
              caseId,
              id: r.id,
              requestId: crypto.randomUUID(),
              confirmed: true,
            },
            signal,
          );
          if (!here() || signal.aborted) return;
          if (answer.id !== r.id || !r.body.includes(answer.quote))
            throw Error("Unable to confirm this quotation.");
          feedback(
            out,
            "Gemini suggests checking the " +
              answer.focus +
              " in “" +
              answer.quote +
              "”. Verify it in the full source.",
          );
        },
        true,
      );
    }
  };
  if (canAssist) {
    const out = get("[data-write-status]"),
      consent = get("[data-allow]");
    const payload = () => ({
      caseId,
      frame,
      purpose: "draft",
      sources: ids(),
      claims: claims(),
      draftType: get("[data-format]").value,
      style: get("[data-style]").value,
      ...(get("[data-work]").value ? { workId: get("[data-work]").value } : {}),
    });
    for (const field of get("[data-write]").querySelectorAll("select"))
      field.onchange = () =>
        clearSuggestion("Options changed. Review the material again.");
    get("[data-inspect]").onclick = () => {
      clearSuggestion();
      if (!loaded || selected.filter((r) => r.kind === "order").length !== 1)
        return feedback(
          out,
          "Attach one current reviewed order from your collection first.",
          true,
        );
      if (!validLinks())
        return feedback(
          out,
          "Check each proposition below or clear both fields for a topic reference.",
          true,
        );
      if (assistedBinding && binding() !== assistedBinding)
        return feedback(
          out,
          "Restore the original references or clear the assisted draft before starting again.",
          true,
        );
      const request = payload(),
        choice = binding();
      if (
        assistedSave &&
        ["workId", "style", "draftType"].some(
          (k) => request[k] !== assistedSave[k],
        )
      )
        return feedback(
          out,
          "Save this draft first. A different work item or writing format needs a separate review.",
          true,
        );
      action(
        out,
        async (signal) => {
          const response = await assist({ ...request, preview: true }, signal);
          if (!here() || signal.aborted || choice !== binding()) return;
          get("[data-material]").textContent = showDisclosure(
            response.materials,
          );
          get("[data-disclosure]").hidden = false;
          if (response.eligible !== true || !response.digest) {
            feedback(
              out,
              response.reason ||
                "This material has no approval for assisted writing. Continue in the private editor.",
              true,
            );
          } else {
            get("[data-eligible]").hidden = false;
            disclosure = {
              request,
              digest: response.digest,
              previewReceipt: response.previewReceipt,
              binding: choice,
            };
            feedback(
              out,
              "No material has been sent to Gemini. Review every passage before deciding.",
            );
          }
          out.focus();
        },
        true,
      );
    };
    get("[data-generate]").onclick = () => {
      if (!consent.checked || !disclosure || disclosure.binding !== binding())
        return feedback(
          out,
          "Review the material and confirm permission for this request first.",
          true,
        );
      const offered = disclosure;
      clearSuggestion();
      action(
        out,
        async (signal) => {
          const response = await assist(
            {
              ...offered.request,
              preview: false,
              digest: offered.digest,
              previewReceipt: offered.previewReceipt,
              confirmed: true,
              requestId: crypto.randomUUID(),
            },
            signal,
          );
          if (!here() || signal.aborted) return;
          if (
            response.digest !== offered.digest ||
            offered.binding !== binding()
          )
            throw Error(
              "The source selection changed. Review the material again.",
            );
          const result = response.result;
          if (!result?.body || !result.evidence?.length) {
            feedback(
              out,
              "No supported comparison was returned. Check the full matter and prepare the draft manually.",
              true,
            );
            out.focus();
            return;
          }
          if (!response.receipt)
            throw Error(
              "The preparation could not be verified. Review the material again.",
            );
          const { workId, style, draftType } = offered.request;
          suggestion = {
            result,
            binding: offered.binding,
            save: {
              receipt: response.receipt,
              style,
              draftType,
              ...(workId ? { workId } : {}),
              reviewed: true,
            },
          };
          get("[data-prose]").textContent = result.body;
          const references = new Set(
            result.evidence
              .flatMap((r) => [r.order, r.authority])
              .filter(Boolean),
          );
          for (const index of references) {
            const item = selected[index - 1];
            if (!item) throw Error("Check the proposed references again.");
            const p = document.createElement("p");
            p.textContent =
              "[" + index + "] " + item.title + " · " + item.locator;
            get("[data-cited]").append(p);
          }
          get("[data-suggestion]").hidden = false;
          feedback(
            out,
            "Suggested by " +
              response.model +
              ". Nothing has been inserted or saved. " +
              (response.coverage || ""),
          );
          out.focus();
        },
        true,
      );
    };
    get("[data-discard]").onclick = () => {
      clearSuggestion("Suggestion discarded. Your working draft is unchanged.");
      get("[data-inspect]").focus();
    };
    get("[data-insert]").onclick = () => {
      if (
        !suggestion ||
        suggestion.binding !== binding() ||
        (inserted && inserted !== binding()) ||
        !loaded
      )
        return feedback(
          out,
          "Recheck the selected references before adding this writing.",
          true,
        );
      const { body, title } = suggestion.result;
      if (!append(body))
        return feedback(
          out,
          "This addition is too long for the current draft. Shorten your draft before appending.",
          true,
        );
      if (!draft.elements.title.value)
        draft.elements.title.value = (title + " · " + current.file_ref).slice(
          0,
          160,
        );
      assistedSave = suggestion.save;
      assistedBinding = inserted = binding();
      get("[data-write-check]").hidden = false;
      reviewCheck.checked = false;
      clearSuggestion();
      get("[data-write]").open = false;
      feedback(
        msg,
        "Added to the private editor. Check the wording and references before saving.",
      );
    };
  }
  mountOfficial({
    get,
    call,
    action,
    feedback,
    here,
    caseId,
    reload,
    change,
    query,
  });
  draft.onsubmit = (e) => {
    e.preventDefault();
    const title = draft.elements.title.value.trim(),
      body = draft.elements.body.value.trim();
    if (!validLinks() || incomplete) return;
    if (assistedBinding && assistedBinding !== binding())
      return feedback(
        msg,
        "The assisted writing refers to a different selection. Restore its references and propositions in the same order or clear the draft before writing again.",
        true,
      );
    if (assistedBinding && !reviewCheck.checked)
      return feedback(
        msg,
        "Review the assisted writing against the full sources before saving.",
        true,
      );
    if (
      !get("[data-reconcile]").hidden &&
      !get("[data-reconcile] input").checked
    )
      return feedback(
        msg,
        "Check the changed citations against the draft first.",
        true,
      );
    if (!loaded && selected.length)
      return feedback(msg, "Check current availability before saving.", true);
    if (!title || !body) {
      feedback(msg, "A title and draft text are required.", true);
      return;
    }
    if (selected.some((r) => !items.some((item) => item.id === r.id))) {
      feedback(msg, "Remove unavailable references before saving.", true);
      return;
    }
    action(msg, async () => {
      if (selected.length || prior() || frame)
        await call("draft", {
          caseId,
          id: saveId,
          title,
          body,
          sources: ids(),
          claims: claims(),
          ...(frame ? { frame } : {}),
          ...(assistedBinding ? { assistance: assistedSave } : {}),
          ...(prior() ? { parent: prior().id } : {}),
          confirmed: true,
        });
      else await saveDraft({ title, body, id: saveId });
      if (!here()) return;
      draft.reset();
      clearSuggestion();
      inserted = assistedBinding = assistedSave = null;
      get("[data-write-check]").hidden = true;
      get("[data-reconcile]").hidden = true;
      selected = [];
      legalLinks();
      get("[data-baseline]").hidden = true;
      get("[data-earlier]").replaceChildren();
      get("[data-difference]").replaceChildren();
      saveId = crypto.randomUUID();
      render();
      updateDraft();
      feedback(msg, "Private draft saved.");
      if (!block.dataset.unsaved) await refresh();
      else
        feedback(
          msg,
          "Private draft saved. Save the other unsaved entries, then refresh to continue.",
        );
    });
  };
  updateDraft();
  await reload();
}
