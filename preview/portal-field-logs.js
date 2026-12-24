// Field Logs, Unified Activity & Comms Log, and Opt-In PII-Masked Source-First AI Draft UI.

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderFieldLogsWorkspace(container, { scope, apiCall, onNotify }) {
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
      <div class="ops-status" data-role="fl-status" aria-live="polite"></div>

      <div class="ops-grid">
        <div class="card">
          <h3>Submit Immutable Field Log</h3>
          <form data-form="fl-submit" class="stack-form">
            <label>Matter ID (UUID) <input name="case_id" required placeholder="Matter UUID" /></label>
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
            <label>Outcome / Reference <textarea name="outcome" rows="2" maxlength="1000" placeholder="Received claim stub #..."></textarea></label>
            <button type="submit" class="btn primary">Record Field Log</button>
          </form>
        </div>

        <div class="card">
          <h3>Unified Activity &amp; Comms Log</h3>
          <form data-form="act-add" class="stack-form">
            <label>Matter ID (UUID) <input name="case_id" required placeholder="Matter UUID" /></label>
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

      <div class="card" style="margin-top:1rem;">
        <h3>Recent Field Logs</h3>
        <div data-role="fl-list"><p class="muted">Loading field logs...</p></div>
      </div>

      <div class="card" style="margin-top:1rem;">
        <h3>Opt-In PII-Masked AI Draft Preview (RA 10173)</h3>
        <p class="muted">Masks Philippine TINs, emails, phone numbers, and government IDs before drafting. Output is always marked <strong>AI-Assisted Draft — Unreviewed</strong> and never has deadline or legal authority.</p>
        <form data-form="ai-mask" class="stack-form">
          <label>Text to Mask <textarea name="text" rows="2" required placeholder="Paste notes containing TIN 123-456-789 or 0917-555-1234..."></textarea></label>
          <button type="submit" class="btn secondary">Preview RA 10173 PII Masking</button>
        </form>
        <pre data-role="ai-mask-output" class="muted" style="white-space:pre-wrap;margin-top:0.5rem;"></pre>
      </div>
    </section>
  `;

  const statusEl = container.querySelector('[data-role="fl-status"]');
  const listEl = container.querySelector('[data-role="fl-list"]');
  const maskOutEl = container.querySelector('[data-role="ai-mask-output"]');

  const setStatus = (msg, isErr = false) => {
    statusEl.textContent = msg;
    statusEl.className = isErr ? "ops-status error" : "ops-status";
    if (onNotify) onNotify(msg, isErr);
  };

  async function loadAll() {
    try {
      const res = await apiCall({ op: "ops.field_log.list", scope });
      const items = Array.isArray(res?.result) ? res.result : [];
      listEl.innerHTML = items.length
        ? items
            .map(
              (fl) => `
            <article class="ops-item">
              <strong>${esc(fl.visit_type)} — ${esc(fl.location_description)}</strong>
              <p class="muted">${esc(fl.file_ref || "")} · Logged by ${esc(fl.submitted_by_name || "Staff")} · ${esc(fl.server_confirmed_at || "")}</p>
              <p>${esc(fl.purpose)}${fl.outcome ? " — " + esc(fl.outcome) : ""}</p>
            </article>`
            )
            .join("")
        : `<p class="muted">No field logs recorded yet.</p>`;
    } catch (err) {
      setStatus(err?.message || "Could not load field logs.", true);
    }
  }

  container.querySelector('[data-form="fl-submit"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    try {
      await apiCall({
        op: "ops.field_log.submit",
        scope,
        caseId: String(fd.get("case_id") || "").trim(),
        idempotencyKey: "fl-" + crypto.randomUUID(),
        visitType: String(fd.get("visit_type") || "agency_filing"),
        locationDescription: String(fd.get("location_description") || "").trim(),
        purpose: String(fd.get("purpose") || "").trim(),
        outcome: String(fd.get("outcome") || "").trim()
      });
      ev.currentTarget.reset();
      setStatus("Field log recorded with server timestamp.");
      await loadAll();
    } catch (err) {
      setStatus(err?.message || "Could not record field log.", true);
    }
  });

  container.querySelector('[data-form="act-add"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    try {
      await apiCall({
        op: "ops.activity.add",
        scope,
        caseId: String(fd.get("case_id") || "").trim(),
        entryCategory: String(fd.get("entry_category") || "note"),
        visibility: String(fd.get("visibility") || "internal"),
        title: String(fd.get("title") || "").trim(),
        body: String(fd.get("body") || "").trim()
      });
      ev.currentTarget.reset();
      setStatus("Activity log entry saved.");
    } catch (err) {
      setStatus(err?.message || "Could not save activity entry.", true);
    }
  });

  container.querySelector('[data-form="ai-mask"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    try {
      const res = await apiCall({
        op: "ops.ai.mask_preview",
        scope,
        text: String(fd.get("text") || "")
      });
      const r = res?.result || {};
      maskOutEl.textContent = `[${r.badge || "AI-Assisted Draft — Unreviewed"} | Redactions: ${r.redactions ?? 0}]\n${r.maskedText || ""}`;
    } catch (err) {
      setStatus(err?.message || "PII mask preview failed.", true);
    }
  });

  container.querySelector('[data-action="refresh-logs"]')?.addEventListener("click", loadAll);
  loadAll();
}
