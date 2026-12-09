// Volatile, opt-in comparison. Evidence comes from the authenticated preview.
// Never submit model material via named form controls, logs or browser storage.
const kindNames = {
  brief: "Matter brief",
  draft: "Draft",
  task: "Task",
  date: "Docket date",
  note: "Note",
  release: "Client update",
};
const basis = {
  explicit: "Direct connection",
  inferred: "Inferred connection",
  uncertain: "Needs confirmation",
};
function line(parent, tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}
function checkedSource(form, packet, caseId) {
  const input = form.elements,
    fileId = input.fileId.value;
  return {
    purpose: "analysis",
    caseId,
    frame: packet.frame,
    fileId,
    fileHash: packet.fileHashes[fileId],
    locator: input.locator.value.trim(),
    passage: input.passage.value.trim(),
  };
}
function sameView(data, source) {
  const materials = data?.materials;
  return (
    typeof data?.coverage === "string" &&
    data.coverage.trim() &&
    typeof data?.digest === "string" &&
    data.digest.length > 0 &&
    materials?.order === source.passage &&
    Array.isArray(materials.records) &&
    materials.records.length > 0 &&
    materials.records.every(
      (r) =>
        typeof r?.ref === "string" &&
        typeof r.kind === "string" &&
        typeof r.text === "string",
    ) &&
    typeof data.model === "string" &&
    data.model.length > 0
  );
}
function onFile(item, packet) {
  const { cases, entries, work } = packet.detail;
  const rows = {
    brief: cases,
    draft: entries.filter((e) => e.kind === "draft"),
    note: entries.filter((e) => e.kind === "note"),
    date: work.filter((e) => e.kind !== "task"),
    task: work.filter((e) => e.kind === "task"),
    release: packet.releases,
  };
  if (!Object.hasOwn(rows, item.type)) return false;
  const row = rows[item.type].find((e) => e.id === item.id);
  return (
    row &&
    [
      row.summary,
      row.title,
      row.body,
      row.label,
      row.source,
      row.due,
      row.date,
    ].some((value) => typeof value === "string" && value.includes(item.excerpt))
  );
}
function checkedAnswer(data, preview, packet) {
  const result = data?.result;
  return (
    data?.digest === preview.digest &&
    data?.model === preview.model &&
    typeof data.receipt === "string" &&
    data.receipt.length > 0 &&
    Array.isArray(result?.questions) &&
    result.questions.every((q) => typeof q === "string") &&
    Array.isArray(result.effects) &&
    result.effects.every(
      (e) =>
        [
          "type",
          "id",
          "label",
          "source",
          "excerpt",
          "reason",
          "connection",
          "change",
          "missing",
          "review",
        ].every((k) => typeof e?.[k] === "string") &&
        Object.keys(e).length === 10 &&
        Object.hasOwn(basis, e.connection) &&
        onFile(e, packet) &&
        e.source.trim() &&
        e.excerpt.trim() &&
        preview.materials.order.includes(e.source) &&
        preview.materials.records.some((row) => row.text.includes(e.excerpt)),
    )
  );
}

export function mountAssistedComparison(
  root,
  { form, packet, caseId, current, review },
) {
  root.innerHTML = `
    <h3 id="rv-assist-heading">A second check with Gemini</h3>
    <p class="rv-sub">Optional for approved fictional records in Review. Check the exact text before sharing anything with Google. The ordinary file comparison works separately.</p>
    <button type="button" id="rv-assist-preview" class="secondary">Preview what Gemini would receive</button>
    <p id="rv-assist-status" role="status" tabindex="-1"></p>
    <div id="rv-assist-content"></div>
    <button type="button" class="text-button" id="rv-assist-cancel" hidden>Cancel</button>`;
  const find = (id) => root.querySelector("#rv-assist-" + id);
  const open = find("preview"),
    cancel = find("cancel"),
    content = find("content"),
    status = find("status");
  let pending,
    source,
    receipt,
    effects,
    disclosed = false;
  const active = () => form.isConnected && root.isConnected && current();
  const snapshot = () => checkedSource(form, packet, caseId);
  const matches = () =>
    source && JSON.stringify(source) === JSON.stringify(snapshot());
  function notice(message, warning = false) {
    status.className = warning ? "rv-warning" : "rv-sub";
    status.textContent = message;
  }
  function moveTo(node) {
    if (
      active() &&
      (root.contains(document.activeElement) ||
        document.activeElement === document.body)
    ) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "nearest" });
    }
  }
  function reset(message = "", warning = false) {
    pending?.abort();
    pending = source = receipt = effects = undefined;
    disclosed = false;
    open.hidden = false;
    cancel.hidden = true;
    content.replaceChildren();
    notice(message, warning);
  }
  function invalidate() {
    if (!source) return;
    reset(
      "The source changed. Preview the new text before requesting another comparison.",
      true,
    );
  }
  function start(message, buttonText) {
    pending = new AbortController();
    open.hidden = true;
    content.replaceChildren();
    cancel.hidden = false;
    cancel.textContent = buttonText;
    notice(message);
    moveTo(cancel);
    return pending;
  }
  // Capturing the controller identity also invalidates transports that deliver a
  // reply after cancellation. Sensitive response details never become UI errors.
  async function send(task, payload, receive) {
    try {
      const data = await review("assist", payload, task.signal);
      if (task !== pending || task.signal.aborted) return;
      if (!active()) return reset();
      if (!matches()) return invalidate();
      pending = undefined;
      receive(data);
    } catch (error) {
      if (task.signal.aborted || (pending && task !== pending)) return;
      if (!active()) return reset();
      const message =
        error?.status === 401 || error?.status === 403
          ? "Access could not be confirmed. Reopen the matter before continuing."
          : error?.status === 409
            ? "The matter or source may have changed. Check the saved file before trying again."
            : error?.status === 429
              ? "The request allowance has been reached. Continue with the ordinary file comparison."
              : disclosed
                ? "No usable comparison came back. Check the file manually. Google may already have received this request."
                : "The preview could not be verified. Nothing was sent to Gemini. Continue with the ordinary file comparison.";
      reset(message, true);
      moveTo(status);
    }
  }
  function displayPreview(data) {
    if (data?.eligible !== true) {
      reset(
        data?.reason ||
          "This material has no approval for external comparison. Continue with the ordinary file comparison.",
        true,
      );
      moveTo(status);
      return;
    }
    if (!sameView(data, source)) throw Error();
    notice("This preview has not sent text to Google.");
    const heading = line(content, "h4", "What Google Gemini would receive");
    heading.tabIndex = -1;
    line(content, "p", data.model + " · " + data.coverage, "rv-sub");
    const materials = line(content, "div", "", "rv-excerpts");
    materials.tabIndex = 0;
    materials.setAttribute("role", "region");
    materials.setAttribute("aria-label", "Exact passages for Gemini");
    line(materials, "strong", "Order passage");
    line(materials, "p", data.materials.order);
    for (const record of data.materials.records) {
      line(materials, "strong", record.ref + " · " + record.kind);
      line(materials, "p", record.text);
    }
    line(
      content,
      "p",
      "Scroll through all excerpts before approving. Text can identify people or matters. Google receives these excerpts, never the original file. Sending may incur a charge. Cancelling cannot recall text already sent.",
      "rv-sub",
    );
    const controls = document.createElement("div");
    controls.innerHTML = `<label class="rv-check"><input id="rv-assist-confirm" type="checkbox" autocomplete="off"><span>I checked these excerpts against the original and approve this specific disclosure to Google.</span></label>
      <button type="button" class="secondary" disabled id="rv-assist-run">Send and compare</button>`;
    content.append(controls);
    const confirm = find("confirm"),
      run = find("run");
    confirm.onchange = () => {
      run.disabled = !confirm.checked;
    };
    run.onclick = () => {
      if (pending || !confirm.checked || !active() || !run.isConnected) return;
      if (!matches()) return invalidate();
      disclosed = true;
      const task = start(
        "Comparing the authorised excerpts. The file remains unchanged.",
        "Stop comparison",
      );
      send(
        task,
        {
          ...source,
          preview: false,
          digest: data.digest,
          previewReceipt: data.previewReceipt,
          confirmed: true,
          requestId: crypto.randomUUID(),
        },
        (response) => displayResults(response, data),
      );
    };
    cancel.textContent = "Discard preview";
    moveTo(heading);
  }
  function displayResults(data, preview) {
    if (!checkedAnswer(data, preview, packet)) throw Error();
    ({ receipt } = data);
    effects = data.result.effects;
    const heading = line(content, "h4", "Suggested checks");
    heading.id = "rv-assist-results";
    heading.tabIndex = -1;
    notice(
      effects.length
        ? "Verify each suggestion against both passages. Only checked items will accompany your proposal."
        : "No supported link was returned. Check the full file for work that may still need attention.",
      !effects.length,
    );
    line(
      content,
      "p",
      data.model + " · " + (data.coverage || preview.coverage),
      "rv-sub",
    );
    if (data.result.questions.length) {
      line(content, "h5", "Questions still open");
      const list = line(content, "ul", "");
      for (const question of data.result.questions) line(list, "li", question);
      line(
        content,
        "small",
        "Record any unresolved issue in the uncertainty field before saving.",
      );
    }
    for (const [i, item] of effects.entries()) {
      const block = line(content, "article", "", "rv-assisted-check");
      line(
        block,
        "small",
        (kindNames[item.type] || "Record") + " · " + basis[item.connection],
        "rv-tag",
      );
      line(block, "h5", item.label);
      line(block, "p", item.change, "rv-assist-change");
      line(block, "strong", "In the order · " + source.locator);
      line(block, "blockquote", item.source);
      line(block, "strong", "On file");
      line(block, "blockquote", item.excerpt);
      line(block, "p", item.reason);
      if (item.missing)
        line(block, "p", "Unresolved · " + item.missing, "rv-warning");
      line(block, "p", item.review, "rv-sub");
      const include = line(block, "label", "", "rv-check");
      const pick = document.createElement("input");
      pick.type = "checkbox";
      pick.autocomplete = "off";
      pick.dataset.assistEffect = String(i);
      include.append(pick);
      line(include, "span", "I checked both passages. Include this finding.");
      pick.onchange = () => {
        if (chosen().length > 8) {
          pick.checked = false;
          notice(
            "Choose up to eight checks. Review the remaining connections separately.",
            true,
          );
          return;
        }
        selectionCount();
      };
    }
    if (effects.length) {
      line(
        content,
        "small",
        "Save selected findings within ten minutes of comparison. If the review expires, discard the suggestions and continue manually or compare again.",
      );
      const total = line(content, "p", "", "rv-assist-selection");
      total.id = "rv-assist-count";
      total.setAttribute("role", "status");
      selectionCount();
    }
    cancel.textContent = "Discard Gemini suggestions";
    moveTo(heading);
  }
  function chosen() {
    return [...root.querySelectorAll("[data-assist-effect]:checked")].map(
      (node) => effects[Number(node.dataset.assistEffect)],
    );
  }
  function selectionCount() {
    find("count").textContent =
      chosen().length +
      " of " +
      effects.length +
      " selected · Nothing saved yet.";
  }
  open.onclick = () => {
    if (!active() || pending || open.hidden) return;
    const data = snapshot();
    if (
      !data.fileHash ||
      !packet.cleanFiles.includes(data.fileId) ||
      packet.incomplete
    ) {
      notice(
        "A complete matter and a saved original with a current security check are required. You can still compare a verified passage manually.",
        true,
      );
      moveTo(status);
      return;
    }
    if (!data.locator || data.passage.length < 8) {
      notice(
        "Enter the page or paragraph and verify a passage of at least eight characters.",
        true,
      );
      form.elements[data.locator ? "passage" : "locator"].focus();
      return;
    }
    source = data;
    const task = start(
      "Checking access and preparing a private preview…",
      "Cancel preview",
    );
    send(task, { ...source, preview: true }, displayPreview);
  };
  cancel.onclick = () => {
    if (
      effects &&
      chosen().length &&
      !window.confirm("Discard the Gemini findings selected for this proposal?")
    )
      return;
    const message =
      pending && disclosed
        ? "Comparison stopped. Google may already have received the approved excerpts."
        : "The ordinary file comparison is still available.";
    if (effects && chosen().length) form.elements.verified.checked = false;
    reset(message);
    open.focus();
  };
  for (const el of [form.elements.passage, form.elements.locator])
    el.addEventListener("input", invalidate);
  form.addEventListener("reset", () => reset());
  return {
    reset,
    invalidate,
    forSave() {
      if (pending)
        throw Error("Wait for the comparison or cancel it before saving.");
      if (!source) return {};
      if (!active() || !matches()) {
        invalidate();
        throw Error(
          "The comparison changed. Check the current passage before saving.",
        );
      }
      const accepted = effects ? chosen() : [];
      if (accepted.length > 8)
        throw Error("Select no more than eight suggestions.");
      return accepted.length
        ? { assistance: { receipt, effects: accepted } }
        : {};
    },
  };
}
