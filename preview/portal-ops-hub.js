// Unified Operations Hub & 4-Panel Client Progress Portal mount module
import { BRAND } from "./brand.js";
import {
  esc,
  resolveCapabilities,
  renderErrorAlert,
  extractSpreadsheetId,
  parseCsvForReconciliation,
} from "./portal-pickers.js";
import { renderParalegalWorkspace } from "./portal-paralegal.js";
import { renderWorkstreamsWorkspace } from "./portal-workstreams.js";
import { renderFieldLogsWorkspace } from "./portal-field-logs.js";
import { renderFoldersWorkspace } from "./portal-folders.js";

function formatPesos(centavos) {
  const n = Number(centavos || 0) / 100;
  return "₱" + n.toLocalString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

  let cachedMatters = null;
  let mattersPromise = null;

  async function getMatters(force = false) {
    if (!force && Array.isArray(cachedMatters)) return cachedMatters;
    if (!force && mattersPromise) return mattersPromise;
    mattersPromise = apiCall({ op: "ops.matter.list", scope })
      .then((res) => {
        cachedMatters = Array.isArray(res?.result) ? res.result : [];
        return cachedMatters;
      })
      .catch((err) => {
        if (Array.isArray(cachedMatters)) return cachedMatters;
        throw err;
      })
      .finally(() => {
        mattersPromise = null;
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
        ${isLawyer ? `<button type="button" role="tab" class="btn secondary" data-hub-tab="sheets" aria-selected="false">Sheets Reconciliation (Read-Only)</button>` : ""}
      </div>
      <div data-role="hub-body"></div>
    </div>
  `;

  const bodyEl = container.querySelector('[data-role="hub-body"]');
  
  from file preserved (showTab, shared, client panels)
  container.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-hub-tab]");
    if (btn) showTab(btn.dataset.hubTab);
  });

  showTab("paralegal");
}
