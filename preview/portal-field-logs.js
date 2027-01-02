// Field Logs, Unified Activity & Comms Log, and Opt-In PII-Masked Source-First AI Draft UI.
import {
  esc,
  formatManilaDateTime,
  formatMatterOption,
  renderSearchablePicker,
  bindSearchablePickers,
  updateSearchablePicker,
  renderErrorAlert,
} from "./portal-pickers.js";

const CATEGORY_LABELS = {
  comm_verbal: "Verbal Call / Meeting",
  comm_email: "Email Correspondence",
  status_summary: "Status Summary",
  note: "Internal Note",
  payment: "Payment",
  exception: "Exception",
};

const VISIBILITY_LABELS = {
  internal: "Internal Only",
  client_candidate: "Candidate for Client Update",
  client_released: "Client Released",
};

export function renderFieldLogsWorkspace(container, { scope, apiCall, onNotify, matters = [], getMatters }) {
  if (!container) return;

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="field-logs-workspace">
      <div class="panel-head">
        <div>
          <p class="eyebrow">Field &amp; Communications Ledger</p>
          <h2>Paralegal Field Logs &amp; Activity Log</h2>
        </div>
        <button type="button" class="btn secondary" data-action="refresh-logs">Refresh</button>
      </div>
      <div class="ops-status" data-role="fl-status" role="status" aria-live="polite"></div>

      <div class="ops-grid">
        <div class="card">
          <h3>Submit Immutable Field Log</h3>
          <form data-form="fl-submit" class="stack-form">
            ${renderSearchablePicker({
              pickerId: "fl-submit-matter",
              name: "case_id",
              label: "Matter",
              placeholder: "Choose a matter",
              searchPlaceholder: "Search by matter ref or client name…",
              emptyMessage: "No matters available yet. Open a matter in Intake first.",
              items: matters,
              formatLabel: formatMatterOption,
            })}
            <div class="field-row">
              <label>Visit Type
                <select name="visit_type">
                  <option value="agency_filing">Agency Filing</option>
                  <option value="court_filing">Court Filing</option>
                  <option value="agency_follow_up">Agency Follow-Up</option>
                  <option value="notarization">Notarization</option>
                  <option value="client_errand">Client Errand</option>
                </select>
              </label>
              <label>Location / Office <input name="location_description" required maxlength="300" placeholder="BIR RDO 39 / Quezon City Hall" /></label>
            </div>
            <label>Purpose <input name="purpose" required maxlength="500" placeholder="File ONETT package and pay CGT" /></label>
            <label>Outcome / Reference <textarea name="outcome" rows="2" maxlength="1000" placeholder="Received claim stub #…"></textarea></label>
            <button type="submit" class="btn primary">Record Field Log</button>
          </form>
        </div>

        <div class="card">
          <h3>Unified Activity &amp; Comms Log</h3>
          <form data-form="act-add" class="stack-form">
            ${renderSearchablePicker({
              pickerId: "act-add-matter",
              name: "case_id",
              label: "Matter",
              placeholder: "Choose a matter",
              searchPlaceholder: "Search by matter ref or client name…",
              emptyMessage: "No matters available yet. Open a matter in Intake first.",
              items: matters,
              formatLabel: formatMatterOption,
            })}
            <div class="field-row">
              <label>Category
                <select name="entry_category">
                  <option value="comm_verbal">Verbal Call / Meeting</option>
                  <option value="comm_email">Email Correspondence</option>
                  <option value="status_summary">Status Summary</option>
                  <option value="note">Internal Note</option>
                </select>
              </label>
              <label>Visibility
                <select name="visibility">
                  <option value="internal">Internal Only</option>
                  <option value="client_candidate">Candidate for Client Update</option>
                </select>
              </label>
            </div>
            <label>Heading <input name="title" required maxlength="160" placeholder="e.g. Call with RD Examiner" /></label>
            <label>Summary <textarea name="body" required rows="2" maxlength="10000"></textarea></label>
            <button type="submit" class="btn primary">Add Activity Entry</button>
          </form>
        </div>
      </div>

      <div class="card ops-section-gap">
        <h3>Unified Activity &amp; Comms Entries</h3>
        <div data-role="act-list"><p class="muted">Loading activity entries…</p></div>
      </div>

      <div class="card ops-section-gap">
        <h3>Recent Field Logs</h3>
        <div data-role="fl-list"><p class="muted">Loading field logs…</p></div>
      </div>

      <div class="card ops-section-gap">
        <h3>Opt-In PII-Masked AI Draft Preview (RA 10173)</h3>
        <p class="muted">Masks Philippine TINs, emails, phone numbers, and government IDs before drafting. Output is always marked <strong>AI-Assisted Draft — Unreviewed</strong> and never has deadline or legal authority.</p>
        <form data-form="ai-mask" class="stack-form">
          <label>Text to Mask <textarea name="text" rows="2" required placeholder="Paste notes containing TIN 123-456-789 or 0917-555-1234…"></textarea></label>
          <button type="submit" class="btn secondary">Preview RA 10173 PII Masking</button>
        </form>
        <pre data-role="ai-mask-output" class="muted ai-mask-output"></pre>
      </div>
    </section>
  `;

  bindSearchablePickers(container);

  const statusEl = container.querySelector('[data-role="fl-status"]');
  const actListEl = container.querySelector('[data-role="act-list"]');
  const listEl = container.querySelector('[data-role="fl-list"]');
  const maskOutEl = container.querySelector('[data-role="ai-mask-output"]');

  const setStatus = (msg, isErr = false) => {
    if (!msg) {
      statusEl.innerHTML = "";
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      return;
    }
    if (isErr) {
      statusEl.className = "ops-status";
      statusEl.removeAttribute("role");
      statusEl.removeAttribute("aria-live");
      statusEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-logs" });
    } else {
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      statusEl.textContent = msg;
    }
    if (onNotify) onNotify(msg, isErr);
  };

  async function loadAll() {
    setStatus("");
    try {
      const [flRes, actRes, loadedMatters] = await Promise.all([
        apiCall({ op: "ops.field_log.list", scope }),
        apiCall({ op: "ops.activity.list", scope }),
        typeof getMatters === "function" ? getMatters() : Promise.resolve(matters),
      ]);
      if (Array.isArray(loadedMatters)) {
        for (const id of ["fl-submit-matter", "act-add-matter"]) {
          updateSearchablePicker(container, id, loadedMatters, {
            placeholder: "Choose a matter",
            emptyMessage: "No matters available yet. Open a matter in Intake first.",
            formatLabel: formatMatterOption,
          });
        }
      }
      const actItems = Array.isArray(actRes?.result) ? actRes.result : [];
      actListEl.innerHTML = actItems.length
        ? actItems
            .map(
              (a) => `
            <article class="ops-item" data-activity-id="${esc(a.id)}">
              <div class="intake-row-top">
                <strong>${esc(a.title)}</strong>
                <div class="btn-row">
                  <span class="badge">${esc(CATEGORY_LABELS[a.entry_category] || a.entry_category || a.kind || "Note")}</span>
                  <span class="badge ${a.visibility === "client_released" ? "badge-live" : ""}">${esc(VISIBILITY_LABELS[a.visibility] || a.visibility || "Internal Only")}</span>
                </div>
              </div>
              <p class="muted">${esc(a.file_ref || "")}${a.case_title ? " — " + esc(a.case_title) : ""} · Logged by ${esc(a.author_name || "Staff")} · <span class="tabular">${esc(formatManilaDateTime(a.created_at))}</span></p>
              <p class="office-entry-body">${esc(a.body)}</p>
            </article>`
            )
            .join("")
        : `<p class="muted">No activity entries recorded yet.</p>`;

      const items = Array.isArray(flRes?.result) ? flRes.result : [];
      listEl.innerHTML = items.length
        ? items
            .map(
              (fl) => `
            <article class="ops-item">
              <strong>${esc(fl.visit_type)} — ${esc(fl.location_description)}</strong>
              <p class="muted">${esc(fl.file_ref || "")} · Logged by ${esc(fl.submitted_by_name || "Staff")} · <span class="tabular">${esc(formatManilaDateTime(fl.server_confirmed_at))}</span></p>
              <p>${esc(fl.purpose)}${fl.outcome ? " — " + esc(fl.outcome) : ""}</p>
            </article>`
            )
            .join("")
        : `<p class="muted">No field logs recorded yet.</p>`;
    } catch (err) {
      const msg = err?.message || "We could not load field and activity logs right now. Please try again.";
      actListEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-logs" });
      listEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-logs" });
      setStatus(msg, true);
    }
  }

  container.querySelector('[data-form="fl-submit"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const fd = new FormData(form);
    const caseId = String(fd.get("case_id") || "").trim();
    if (!caseId) {
      setStatus("Please choose a matter before recording a field log.", true);
      return;
    }
    try {
      await apiCall({
        op: "ops.field_log.submit",
        scope,
        caseId,
        idempotencyKey: "fl-" + crypto.randomUUID(),
        visitType: String(fd.get("visit_type") || "agency_filing"),
        locationDescription: String(fd.get("location_description") || "").trim(),
        purpose: String(fd.get("purpose") || "").trim(),
        outcome: String(fd.get("outcome") || "").trim(),
      });
      form.reset();
      await loadAll();
      setStatus("Field log recorded with server timestamp.");
    } catch (err) {
      setStatus(err?.message || "Could not record the field log.", true);
    }
  });

  container.querySelector('[data-form="act-add"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const fd = new FormData(form);
    const caseId = String(fd.get("case_id") || "").trim();
    if (!caseId) {
      setStatus("Please choose a matter before adding an activity entry.", true);
      return;
    }
    try {
      await apiCall({
        op: "ops.activity.add",
        scope,
        caseId,
        entryCategory: String(fd.get("entry_category") || "note"),
        visibility: String(fd.get("visibility") || "internal"),
        title: String(fd.get("title") || "").trim(),
        body: String(fd.get("body") || "").trim(),
      });
      form.reset();
      await loadAll();
      setStatus("Activity log entry saved.");
    } catch (err) {
      setStatus(err?.message || "Could not save the activity entry.", true);
    }
  });

  container.querySelector('[data-form="ai-mask"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    try {
      const res = await apiCall({
        op: "ops.ai.mask_preview",
        scope,
        text: String(fd.get("text") || ""),
      });
      const r = res?.result || {};
      maskOutEl.textContent = `[${r.badge || "AI-Assisted Draft — Unreviewed"} | Redactions: ${r.redactions ?? 0}]\n${r.maskedText || ""}`;
    } catch (err) {
      setStatus(err?.message || "RA 10173 PII masking preview could not be completed.", true);
    }
  });

  container.addEventListener("click", (ev) => {
    const btn = ev.target.closest('[data-action="refresh-logs"],[data-retry-action="refresh-logs"]');
    if (btn) void loadAll();
  });

  loadAll();
}
