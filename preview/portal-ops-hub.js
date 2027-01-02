// Unified Operations Hub & 4-Panel Client Progress Portal mount module
import { BRAND } from "./brand.js";
import {
  esc,
  formatManilaDateTime,
  resolveCapabilities,
  renderErrorAlert,
  extractSpreadsheetId,
  parseCsvForReconciliation,
} from "./portal-pickers.js";
import { renderParalegalWorkspace } from "./portal-paralegal.js";
import { renderWorkstreamsWorkspace } from "./portal-workstreams.js";
import { renderFieldLogsWorkspace } from "./portal-field-logs.js";
import { renderFoldersWorkspace } from "./portal-folders.js";
import { renderAssignmentsWorkspace } from "./portal-assignments.js";
import { renderWorkProductsWorkspace } from "./portal-work-products.js";

function formatPesos(centavos) {
  const n = Number(centavos || 0) / 100;
  return "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function discrepancyLabel(kind) {
  return (
    {
      matched: "Matched",
      status_mismatch: "Status mismatch",
      date_mismatch: "Date mismatch",
      missing_in_nomothea: "Not in practice records",
      missing_in_sheet: "Not in sheet",
    }[kind] || kind || "Matched"
  );
}

export function renderOperationsHub(container, { scope, membership, apiCall, onNotify }) {
  if (!container) return;
  const caps = resolveCapabilities(membership);
  const isLawyer = Boolean(caps.can_author);
  const canAssign = isLawyer && (scope === "review" ? membership?.role === "review_operator" : true);

  let cachedMatters = null;
  let mattersPromise = null;
  let mattersGeneration = 0;

  async function getMatters(force = false) {
    if (!force && Array.isArray(cachedMatters)) return cachedMatters;
    if (!force && mattersPromise) return mattersPromise;
    const generation = ++mattersGeneration;
    mattersPromise = Promise.resolve()
      .then(() => apiCall({ op: "ops.matter.list", scope }))
      .then((res) => {
        if (!Array.isArray(res?.result)) {
          throw new Error("We could not load matters. Please try again.");
        }
        // Ignore responses superseded by a newer forced refresh.
        if (generation === mattersGeneration) cachedMatters = res.result;
        return res.result;
      })
      .finally(() => {
        if (generation === mattersGeneration) mattersPromise = null;
      });
    return mattersPromise;
  }

  container.innerHTML = `
    <div class="ops-hub" data-testid="ops-hub">
      <div class="tab-bar" role="tablist">
        <button type="button" role="tab" class="btn primary" data-hub-tab="paralegal" aria-selected="true">Today &amp; Orders</button>
        <button type="button" role="tab" class="btn secondary" data-hub-tab="workstreams" aria-selected="false">Agency Workstreams</button>
        <button type="button" role="tab" class="btn secondary" data-hub-tab="field_logs" aria-selected="false">Field &amp; Activity Logs</button>
        <button type="button" role="tab" class="btn secondary" data-hub-tab="folders" aria-selected="false">9-Tab Folders &amp; Signing</button>
        <button type="button" role="tab" class="btn secondary" data-hub-tab="work_products" aria-selected="false">Work Products &amp; Review</button>
        ${isLawyer ? `<button type="button" role="tab" class="btn secondary" data-hub-tab="sheets" aria-selected="false">Sheets Reconciliation (Read-Only)</button>` : ""}
        ${canAssign ? `<button type="button" role="tab" class="btn secondary" data-hub-tab="assignments" aria-selected="false">Matter Assignments</button>` : ""}
      </div>
      <div data-role="hub-body"></div>
    </div>
  `;

  const bodyEl = container.querySelector('[data-role="hub-body"]');

  function renderSheetsPanel() {
    let parsedRows = [];
    let lastPreview = null;

    bodyEl.innerHTML = `
      <section class="panel ops-panel" data-testid="sheets-reconcile-workspace">
        <div class="panel-head">
          <div>
            <p class="eyebrow">Read-Only Reconciliation</p>
            <h2>Google Sheets Tracker Reconciliation (Zero Write-Back)</h2>
          </div>
          <button type="button" class="btn secondary" data-action="refresh-sheets">Refresh</button>
        </div>
        <p class="muted">Reconciles external tracker exports against ${esc(BRAND.firmName)} matters strictly read-only. This workspace never writes back to Google Sheets.</p>
        <div class="ops-status" data-role="sheets-status" role="status" aria-live="polite"></div>

        <div class="card ops-section-gap">
          <h3>Compare Tracker Export (Read-Only)</h3>
          <form data-form="sheets-reconcile" class="stack-form">
            <div class="field-row">
              <label>Google Sheet URL or Spreadsheet ID
                <input name="spreadsheet_input" maxlength="400" placeholder="https://docs.google.com/spreadsheets/d/… or Sheet ID" />
              </label>
              <label>Sheet / Tab Name
                <input name="sheet_name" maxlength="120" value="Master Tracker" placeholder="e.g. Master Tracker" />
              </label>
            </div>
            <label>Upload exported CSV (read-only)
              <input type="file" name="csv_file" accept=".csv,text/csv" />
            </label>
            <label>Or paste CSV rows <span class="muted">(columns: external_ref, status, due_date)</span>
              <textarea name="csv_text" rows="4" placeholder="external_ref,status,due_date&#10;RB-2026-001,engaged,2027-03-29"></textarea>
            </label>
            <div class="btn-row">
              <button type="submit" class="btn primary" data-sheets-mode="preview">Preview diff (read-only)</button>
              <button type="button" class="btn secondary" data-action="save-sheets-snapshot" disabled>Record read-only snapshot</button>
            </div>
          </form>
          <div data-role="sheets-diff" class="ops-section-gap">
            <p class="muted">Upload a CSV export or paste rows above to preview discrepancies against live ${esc(BRAND.firmName)} matters before saving a read-only reconciliation snapshot.</p>
          </div>
        </div>

        <div class="card ops-section-gap">
          <h3>Reconciliation History</h3>
          <div data-role="sheets-list"><p class="muted">Loading reconciliation history…</p></div>
        </div>
      </section>
    `;

    const statusEl = bodyEl.querySelector('[data-role="sheets-status"]');
    const diffEl = bodyEl.querySelector('[data-role="sheets-diff"]');
    const listEl = bodyEl.querySelector('[data-role="sheets-list"]');
    const formEl = bodyEl.querySelector('[data-form="sheets-reconcile"]');
    const saveBtn = bodyEl.querySelector('[data-action="save-sheets-snapshot"]');
    const csvFileInput = formEl?.querySelector('input[name="csv_file"]');
    const csvTextArea = formEl?.querySelector('textarea[name="csv_text"]');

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
        statusEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-sheets" });
      } else {
        statusEl.className = "ops-status";
        statusEl.setAttribute("role", "status");
        statusEl.setAttribute("aria-live", "polite");
        statusEl.textContent = msg;
      }
      if (onNotify) onNotify(msg, isErr);
    };

    function renderDiffPreview(result) {
      const summary = result?.summary || {};
      const rows = Array.isArray(result?.rows) ? result.rows : [];
      diffEl.innerHTML = `
        <div class="diff-summary" aria-label="Reconciliation summary">
          <div><span class="muted">Total rows</span><strong class="tabular">${esc(summary.totalRows ?? rows.length)}</strong></div>
          <div><span class="muted">Matched</span><strong class="tabular">${esc(summary.matched ?? 0)}</strong></div>
          <div><span class="muted">Mismatches</span><strong class="tabular">${esc(summary.mismatches ?? 0)}</strong></div>
          <div><span class="muted">Not in practice</span><strong class="tabular">${esc(summary.missingInNomothea ?? 0)}</strong></div>
        </div>
        ${
          rows.length
            ? `<div class="diff-table-wrap"><table class="diff-table">
                <thead>
                  <tr>
                    <th scope="col">Row</th>
                    <th scope="col">Matter Ref</th>
                    <th scope="col">Sheet Status</th>
                    <th scope="col">Practice Status</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows
                    .map(
                      (r) => `
                    <tr>
                      <td class="tabular">${esc(r.row_number)}</td>
                      <td><strong>${esc(r.external_ref)}</strong></td>
                      <td>${esc(r.sheet_status || "—")}</td>
                      <td>${esc(r.nomothea_status || "—")}</td>
                      <td><span class="badge ${r.discrepancy_kind === "matched" ? "badge-live" : "badge-warn"}">${esc(discrepancyLabel(r.discrepancy_kind))}</span></td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table></div>`
            : `<p class="muted">No valid rows found in the provided CSV export.</p>`
        }
      `;
    }

    async function loadHistory() {
      listEl.innerHTML = `<p class="muted">Loading reconciliation history…</p>`;
      try {
        const res = await apiCall({ op: "ops.sheets.list", scope });
        const sources = Array.isArray(res?.result) ? res.result : [];
        listEl.innerHTML = sources.length
          ? sources
              .map(
                (src) => `
              <article class="ops-item">
                <strong>${esc(src.sheet_name)}</strong>
                <span class="badge badge-live">${esc(src.sync_mode)}</span>
                <p class="muted">Spreadsheet: ${esc(src.spreadsheet_id)} · Rows: <span class="tabular">${esc(src.last_row_count)}</span> · Last synced: <span class="tabular">${esc(src.last_synced_at ? formatManilaDateTime(src.last_synced_at) : "Never")}</span></p>
              </article>`
              )
              .join("")
          : `<p class="muted">No read-only sheet reconciliations recorded yet. Upload a CSV export above to compare against ${esc(BRAND.firmName)} matters.</p>`;
      } catch (err) {
        const msg = err?.message || "We could not load reconciliation history right now. Please try again.";
        listEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-sheets" });
        setStatus(msg, true);
      }
    }

    csvFileInput?.addEventListener("change", async () => {
      const file = csvFileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        if (csvTextArea) csvTextArea.value = text;
        parsedRows = parseCsvForReconciliation(text);
        setStatus(
          parsedRows.length
            ? `Loaded ${parsedRows.length} CSV rows from ${file.name}. Click “Preview diff (read-only)” to compare.`
            : "No data rows detected in that CSV file. Include a header row (external_ref, status, due_date).",
          parsedRows.length === 0
        );
      } catch {
        setStatus("Could not read the selected CSV file.", true);
      }
    });

    formEl?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      setStatus("");
      const fd = new FormData(formEl);
      const csvText = String(fd.get("csv_text") || "");
      parsedRows = parseCsvForReconciliation(csvText);
      if (!parsedRows.length) {
        setStatus("Upload a CSV file or paste CSV rows with an external_ref header before running a read-only preview.", true);
        return;
      }
      try {
        diffEl.innerHTML = `<p class="muted">Computing read-only reconciliation diff…</p>`;
        const res = await apiCall({
          op: "ops.sheets.preview",
          scope,
          rows: parsedRows,
        });
        lastPreview = res?.result || null;
        renderDiffPreview(lastPreview);
        if (saveBtn) saveBtn.disabled = !parsedRows.length;
        setStatus("Read-only diff preview ready. No changes have been written to Google Sheets or practice matters.");
      } catch (err) {
        const msg = err?.message || "Could not preview the reconciliation diff.";
        diffEl.innerHTML = renderErrorAlert(msg);
        setStatus(msg, true);
      }
    });

    bodyEl.addEventListener("click", async (ev) => {
      const btn = ev.target.closest("button");
      if (!btn) return;
      if (btn.dataset.action === "refresh-sheets" || btn.dataset.retryAction === "refresh-sheets") {
        setStatus("");
        await loadHistory();
        return;
      }
      if (btn.dataset.action === "save-sheets-snapshot") {
        if (!parsedRows.length) {
          setStatus("Preview a CSV export before recording a reconciliation snapshot.", true);
          return;
        }
        const fd = new FormData(formEl);
        const rawInput = String(fd.get("spreadsheet_input") || "").trim();
        const spreadsheetId = extractSpreadsheetId(rawInput) || "csv-upload-" + new Date().toISOString().slice(0, 10);
        const sheetName = String(fd.get("sheet_name") || "Master Tracker").trim() || "Master Tracker";
        try {
          saveBtn.disabled = true;
          const res = await apiCall({
            op: "ops.sheets.reconcile",
            scope,
            spreadsheetId,
            sheetName,
            rows: parsedRows,
          });
          lastPreview = res?.result || lastPreview;
          if (lastPreview) renderDiffPreview(lastPreview);
          setStatus("Read-only reconciliation snapshot recorded.");
          await loadHistory();
        } catch (err) {
          setStatus(err?.message || "Could not record the reconciliation snapshot.", true);
        } finally {
          saveBtn.disabled = !parsedRows.length;
        }
      }
    });

    loadHistory();
  }

  function showTab(tab) {
    // Clear stale portal-level toast/status messages when switching tabs.
    if (onNotify) onNotify("", false);
    container.querySelectorAll("[data-hub-tab]").forEach((btn) => {
      const active = btn.dataset.hubTab === tab;
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.className = active ? "btn primary" : "btn secondary";
    });
    const shared = { scope, membership, apiCall, onNotify, matters: cachedMatters || [], getMatters };
    if (tab === "paralegal") renderParalegalWorkspace(bodyEl, shared);
    else if (tab === "workstreams") renderWorkstreamsWorkspace(bodyEl, shared);
    else if (tab === "field_logs") renderFieldLogsWorkspace(bodyEl, shared);
    else if (tab === "folders") renderFoldersWorkspace(bodyEl, shared);
    else if (tab === "work_products") renderWorkProductsWorkspace(bodyEl, shared);
    else if (tab === "sheets" && isLawyer) renderSheetsPanel();
    else if (tab === "assignments" && canAssign) renderAssignmentsWorkspace(bodyEl, shared);
  }

  container.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-hub-tab]");
    if (btn) showTab(btn.dataset.hubTab);
  });

  showTab("paralegal");
}

export async function renderClientProgressPanels(container, { scope, apiCall }) {
  if (!container) return;

  async function loadPanels() {
    container.innerHTML = `<p class="muted" role="status">Loading your attorney-approved matter progress…</p>`;
    try {
      const res = await apiCall({ op: "ops.client.overview", scope });
      const data = res?.result || {};
      const milestones = Array.isArray(data.milestones) ? data.milestones : [];
      const activity = Array.isArray(data.approved_activity) ? data.approved_activity : [];
      const pending = Array.isArray(data.pending_requirements) ? data.pending_requirements : [];
      const docs = Array.isArray(data.released_documents) ? data.released_documents : [];

      container.innerHTML = `
        <section class="client-progress-section" data-testid="client-progress-panels" aria-labelledby="client-progress-heading">
          <div class="section-head">
            <div>
              <p class="eyebrow">ATTORNEY-APPROVED OVERVIEW</p>
              <h2 id="client-progress-heading">Matter progress</h2>
            </div>
          </div>
          <div class="client-progress-grid">
            <div class="card">
              <p class="eyebrow">Milestones</p>
              <h3>Approved Milestones (<span class="tabular">${milestones.length}</span>)</h3>
              ${
                milestones.length
                  ? milestones
                      .map(
                        (m) =>
                          `<article class="ops-item"><strong>${esc(m.title)}</strong><p class="muted">${esc(m.matter_label)}${m.date ? ` · <span class="tabular">${esc(m.date)}</span>` : ""}</p><p>${esc(m.body)}</p></article>`
                      )
                      .join("")
                  : `<p class="muted">No approved milestones yet.</p>`
              }
            </div>
            <div class="card">
              <p class="eyebrow">Activity</p>
              <h3>Approved Government &amp; Matter Activity (<span class="tabular">${activity.length}</span>)</h3>
              ${
                activity.length
                  ? activity
                      .map(
                        (a) =>
                          `<article class="ops-item"><strong>${esc(a.title)}</strong><p class="muted">${esc(a.matter_label)}</p><p>${esc(a.body)}</p></article>`
                      )
                      .join("")
                  : `<p class="muted">No approved activity updates yet.</p>`
              }
            </div>
            <div class="card">
              <p class="eyebrow">Requirements &amp; Fees</p>
              <h3>Pending Requirements &amp; Fee Notices (<span class="tabular">${pending.length}</span>)</h3>
              ${
                pending.length
                  ? pending
                      .map(
                        (p) =>
                          `<article class="ops-item"><strong>${esc(p.title)}</strong>${p.fee_centavos ? ` <span class="badge tabular">${formatPesos(p.fee_centavos)}</span>` : ""}<p class="muted">${esc(p.matter_label)} ${p.due_date ? '· Due <span class="tabular">' + esc(p.due_date) + "</span>" : ""}</p><p>${esc(p.body)}</p></article>`
                      )
                      .join("")
                  : `<p class="muted">No pending client requirements.</p>`
              }
            </div>
            <div class="card">
              <p class="eyebrow">Documents</p>
              <h3>Released Documents (<span class="tabular">${docs.length}</span>)</h3>
              ${
                docs.length
                  ? docs
                      .map(
                        (d) =>
                          `<article class="ops-item"><strong>${esc(d.title)}</strong><p class="muted">${esc(d.matter_label)}</p><p>${esc(d.body)}</p></article>`
                      )
                      .join("")
                  : `<p class="muted">No released documents yet.</p>`
              }
            </div>
          </div>
        </section>
      `;
    } catch (err) {
      container.innerHTML = renderErrorAlert(
        err?.message || "We could not load your attorney-approved progress summary right now. Please try again.",
        { retryAction: "retry-client-panels" }
      );
    }
  }

  if (container.dataset.retryBound !== "true") {
    container.dataset.retryBound = "true";
    container.addEventListener("click", (ev) => {
      if (ev.target.closest('[data-retry-action="retry-client-panels"]')) {
        void loadPanels();
      }
    });
  }

  await loadPanels();
}
