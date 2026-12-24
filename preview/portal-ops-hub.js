// Unified Operations Hub & 4-Panel Client Progress Portal mount module
import { renderParalegalWorkspace } from "./portal-paralegal.js";
import { renderWorkstreamsWorkspace } from "./portal-workstreams.js";
import { renderFieldLogsWorkspace } from "./portal-field-logs.js";
import { renderFoldersWorkspace } from "./portal-folders.js";

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatPesos(centavos) {
  const n = Number(centavos || 0) / 100;
  return "PHP " + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function renderOperationsHub(container, { scope, membership, apiCall, onNotify }) {
  if (!container) return;
  const caps = membership?.capabilities || {};
  const isLawyer = Boolean(caps.can_author);

  container.innerHTML = `
    <div class="ops-hub" data-testid="nomothea-ops-hub">
      <div class="tab-bar" role="tablist" style="margin-bottom:1rem;">
        <button type="button" role="tab" class="btn primary" data-hub-tab="paralegal" aria-selected="true">Today &amp; Orders</button>
        <button type="button" role="tab" class="btn secondary" data-hub-tab="workstreams" aria-selected="false">Agency Workstreams</button>
        <button type="button" role="tab" class="btn secondary" data-hub-tab="field_logs" aria-selected="false">Field &amp; Activity Logs</button>
        <button type="button" role="tab" class="btn secondary" data-hub-tab="folders" aria-selected="false">9-Tab Folders &amp; Signing</button>
        ${isLawyer ? `<button type="button" role="tab" class="btn secondary" data-hub-tab="sheets" aria-selected="false">Sheets Reconciliation (Read-Only)</button>` : ""}
      </div>
      <div data-role="hub-body"></div>
    </div>
  `;

  const bodyEl = container.querySelector('[data-role="hub-body"]');

  async function renderSheetsPanel() {
    bodyEl.innerHTML = `
      <section class="panel ops-panel" data-testid="sheets-reconcile-workspace">
        <div class="panel-head">
          <div>
            <p class="eyebrow">Read-Only Reconciliation</p>
            <h2>Google Sheets Tracker Reconciliation (Zero Write-Back)</h2>
          </div>
          <button type="button" class="btn secondary" data-action="refresh-sheets">Refresh</button>
        </div>
        <p class="muted">Reconciles external tracker exports against Nomothea matters strictly read-only. Nomothea never writes back to Google Sheets.</p>
        <div data-role="sheets-list"><p class="muted">Loading reconciliation history...</p></div>
      </section>
    `;
    const listEl = bodyEl.querySelector('[data-role="sheets-list"]');
    try {
      const res = await apiCall({ op: "ops.sheets.list", scope });
      const sources = Array.isArray(res?.result) ? res.result : [];
      listEl.innerHTML = sources.length
        ? sources
            .map(
              (src) => `
            <article class="ops-item">
              <strong>${esc(src.sheet_name)}</strong>
              <span class="badge">${esc(src.sync_mode)}</span>
              <p class="muted">Spreadsheet: ${esc(src.spreadsheet_id)} · Rows: ${esc(src.last_row_count)} · Last synced: ${esc(src.last_synced_at || "Never")}</p>
            </article>`
            )
            .join("")
        : `<p class="muted">No read-only sheet reconciliations recorded yet. Ready for MJ's anonymized tracker export.</p>`;
    } catch (err) {
      listEl.innerHTML = `<p class="error">${esc(err?.message || "Could not load reconciliation history.")}</p>`;
    }
  }

  function showTab(tab) {
    container.querySelectorAll("[data-hub-tab]").forEach((btn) => {
      const active = btn.dataset.hubTab === tab;
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.className = active ? "btn primary" : "btn secondary";
    });
    if (tab === "paralegal") renderParalegalWorkspace(bodyEl, { scope, membership, apiCall, onNotify });
    else if (tab === "workstreams") renderWorkstreamsWorkspace(bodyEl, { scope, apiCall, onNotify });
    else if (tab === "field_logs") renderFieldLogsWorkspace(bodyEl, { scope, apiCall, onNotify });
    else if (tab === "folders") renderFoldersWorkspace(bodyEl, { scope, membership, apiCall, onNotify });
    else if (tab === "sheets" && isLawyer) renderSheetsPanel();
  }

  container.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-hub-tab]");
    if (btn) showTab(btn.dataset.hubTab);
  });

  showTab("paralegal");
}

export async function renderClientProgressPanels(container, { scope, apiCall }) {
  if (!container) return;
  container.innerHTML = `<p class="muted">Loading your attorney-approved matter progress...</p>`;
  try {
    const res = await apiCall({ op: "ops.client.overview", scope });
    const data = res?.result || {};
    const milestones = Array.isArray(data.milestones) ? data.milestones : [];
    const activity = Array.isArray(data.approved_activity) ? data.approved_activity : [];
    const pending = Array.isArray(data.pending_requirements) ? data.pending_requirements : [];
    const docs = Array.isArray(data.released_documents) ? data.released_documents : [];

    container.innerHTML = `
      <section class="client-progress-grid" data-testid="client-progress-panels">
        <div class="card">
          <p class="eyebrow">Panel 1</p>
          <h3>Approved Milestones (${milestones.length})</h3>
          ${
            milestones.length
              ? milestones.map((m) => `<article class="ops-item"><strong>${esc(m.title)}</strong><p class="muted">${esc(m.matter_label)} · ${esc(m.date || "")}</p><p>${esc(m.body)}</p></article>`).join("")
              : `<p class="muted">No approved milestones yet.</p>`
          }
        </div>
        <div class="card">
          <p class="eyebrow">Panel 2</p>
          <h3>Approved Government &amp; Matter Activity (${activity.length})</h3>
          ${
            activity.length
              ? activity.map((a) => `<article class="ops-item"><strong>${esc(a.title)}</strong><p class="muted">${esc(a.matter_label)}</p><p>${esc(a.body)}</p></article>`).join("")
              : `<p class="muted">No approved activity updates yet.</p>`
          }
        </div>
        <div class="card">
          <p class="eyebrow">Panel 3</p>
          <h3>Pending Requirements &amp; Fee Notices (${pending.length})</h3>
          ${
            pending.length
              ? pending.map((p) => `<article class="ops-item"><strong>${esc(p.title)}</strong>${p.fee_centavos ? ` <span class="badge">${formatPesos(p.fee_centavos)}</span>` : ""}<p class="muted">${esc(p.matter_label)} ${p.due_date ? "· Due " + esc(p.due_date) : ""}</p><p>${esc(p.body)}</p></article>`).join("")
              : `<p class="muted">No pending client requirements.</p>`
          }
        </div>
        <div class="card">
          <p class="eyebrow">Panel 4</p>
          <h3>Released Documents (${docs.length})</h3>
          ${
            docs.length
              ? docs.map((d) => `<article class="ops-item"><strong>${esc(d.title)}</strong><p class="muted">${esc(d.matter_label)}</p><p>${esc(d.body)}</p></article>`).join("")
              : `<p class="muted">No released documents yet.</p>`
          }
        </div>
      </section>
    `;
  } catch (err) {
    container.innerHTML = `<p class="error">${esc(err?.message || "Could not load client progress panels.")}</p>`;
  }
}
