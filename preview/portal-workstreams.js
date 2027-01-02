// Multi-Agency Workstreams, PH Agency Templates, Official Receipt (OR) Ledger,
// and P.D. 1529 § 117 5-Day Consulta Exception Escalation UI.
import {
  esc,
  formatManilaDateTime,
  formatMatterOption,
  formatWorkstreamOption,
  renderSearchablePicker,
  bindSearchablePickers,
  updateSearchablePicker,
  renderErrorAlert,
} from "./portal-pickers.js";

function formatPesos(centavos) {
  const n = Number(centavos || 0) / 100;
  return "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function renderWorkstreamsWorkspace(
  container,
  { scope, apiCall, onNotify, matters = [], getMatters, onWorkstreamsUpdated }
) {
  if (!container) return;

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="workstreams-workspace">
      <div class="panel-head">
        <div>
          <p class="eyebrow">Philippine Government Filings</p>
          <h2>Multi-Agency Workstreams &amp; OR Ledger</h2>
        </div>
        <button type="button" class="btn secondary" data-action="refresh-ws">Refresh</button>
      </div>
      <div class="ops-status" data-role="ws-status" role="status" aria-live="polite"></div>

      <div class="ops-grid">
        <div class="card">
          <h3>Create Agency Workstream</h3>
          <form data-form="ws-create" class="stack-form">
            ${renderSearchablePicker({
              pickerId: "ws-create-matter",
              name: "case_id",
              label: "Matter",
              placeholder: "Choose a matter",
              searchPlaceholder: "Search by matter ref or client name…",
              emptyMessage: "No matters available yet. Open a matter in Intake first.",
              items: matters,
              formatLabel: formatMatterOption,
            })}
            <label>Workstream Title <input name="title" required maxlength="180" placeholder="e.g. BIR RDO 39 eCAR Application" /></label>
            <div class="field-row">
              <label>Agency Name <input name="agency_name" required maxlength="140" placeholder="BIR RDO 39 Quezon City" /></label>
              <label>Agency Type
                <select name="agency_type">
                  <option value="national_agency">National Agency (BIR / LRA / PSA)</option>
                  <option value="lgu">LGU (City / Municipal Hall)</option>
                  <option value="office">Registry of Deeds / Local Office</option>
                  <option value="regulatory_body">Regulatory Body (SEC / DTI)</option>
                  <option value="court">Court</option>
                  <option value="private_counterparty">Private Counterparty / Bank</option>
                  <option value="other">Other</option>
                </select>
              </label>
            </div>
            <label>Due Date <input type="date" name="due_date" /></label>
            <button type="submit" class="btn primary" data-action="submit-workstream" ${matters.length ? "" : "disabled"}>Create Workstream</button>
          </form>
        </div>

        <div class="card">
          <h3>Record Government Fee / Official Receipt</h3>
          <form data-form="ws-payment" class="stack-form">
            ${renderSearchablePicker({
              pickerId: "ws-payment-workstream",
              name: "workstream_id",
              label: "Workstream",
              placeholder: "Choose a workstream",
              searchPlaceholder: "Search by matter ref, workstream, or agency…",
              emptyMessage: "Create an agency workstream first before recording an Official Receipt.",
              items: [],
              formatLabel: formatWorkstreamOption,
            })}
            <div class="field-row">
              <label>Fee Category
                <select name="fee_category">
                  <option value="cgt">Capital Gains Tax (CGT)</option>
                  <option value="dst">Documentary Stamp Tax (DST)</option>
                  <option value="transfer_tax">LGU Transfer Tax</option>
                  <option value="registration_fee">RD Registration Fee</option>
                  <option value="filing_fee">Court / SEC Filing Fee</option>
                  <option value="certification_fee">Certification Fee</option>
                  <option value="other_gov_fee">Other Government Fee</option>
                </select>
              </label>
              <label>Amount (PHP) <input name="amount" inputmode="decimal" required placeholder="15000.00" /></label>
            </div>
            <div class="field-row">
              <label>Official Receipt # <input name="or_number" required maxlength="80" placeholder="OR-2026-001234" /></label>
              <label>Date Paid <input type="date" name="paid_on" required /></label>
            </div>
            <label>Agency / Bank <input name="agency_name" required maxlength="140" placeholder="Landbank / City Treasurer" /></label>
            <button type="submit" class="btn primary" data-action="submit-payment" disabled>Record Official Receipt</button>
          </form>
        </div>
      </div>

      <div class="card ops-section-gap">
        <h3>Active Workstreams</h3>
        <div data-role="ws-list"><p class="muted">Loading workstreams…</p></div>
      </div>

      <div class="card ops-section-gap">
        <h3>Recorded Official Receipts</h3>
        <div data-role="pay-list"><p class="muted">Loading payments…</p></div>
      </div>
    </section>
  `;

  bindSearchablePickers(container);

  const statusEl = container.querySelector('[data-role="ws-status"]');
  const listEl = container.querySelector('[data-role="ws-list"]');
  const payEl = container.querySelector('[data-role="pay-list"]');
  const wsSubmit = container.querySelector('[data-action="submit-workstream"]');
  const paySubmit = container.querySelector('[data-action="submit-payment"]');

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
      statusEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-ws" });
    } else {
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      statusEl.textContent = msg;
    }
    if (onNotify) onNotify(msg, isErr);
  };

  let templates = [];

  async function loadAll() {
    setStatus("");
    try {
      const [wsRes, tplRes, payRes, loadedMatters] = await Promise.all([
        apiCall({ op: "ops.workstream.list", scope }),
        apiCall({ op: "ops.workstream.templates", scope }),
        apiCall({ op: "ops.workstream.payment_list", scope }),
        typeof getMatters === "function" ? getMatters() : Promise.resolve(matters),
      ]);
      const items = Array.isArray(wsRes?.result) ? wsRes.result : [];
      templates = Array.isArray(tplRes?.result) ? tplRes.result : [];
      const payments = Array.isArray(payRes?.result) ? payRes.result : [];

      if (Array.isArray(loadedMatters)) {
        updateSearchablePicker(container, "ws-create-matter", loadedMatters, {
          placeholder: "Choose a matter",
          emptyMessage: "No matters available yet. Open a matter in Intake first.",
          formatLabel: formatMatterOption,
        });
        if (wsSubmit) wsSubmit.disabled = loadedMatters.length === 0;
      }
      updateSearchablePicker(container, "ws-payment-workstream", items, {
        placeholder: "Choose a workstream",
        emptyMessage: "Create an agency workstream first before recording an Official Receipt.",
        formatLabel: formatWorkstreamOption,
      });
      if (paySubmit) paySubmit.disabled = items.length === 0;
      if (typeof onWorkstreamsUpdated === "function") onWorkstreamsUpdated(items);

      const tplOptions = templates
        .map(
          (t) =>
            `<option value="${esc(t.template_key)}">${esc(t.agency_code)} — ${esc(t.title)} (${esc(t.version_code)})</option>`
        )
        .join("");

      listEl.innerHTML = items.length
        ? items
            .map(
              (ws) => `
            <article class="ops-item">
              <div class="intake-row-top">
                <strong>${esc(ws.title)}</strong>
                <div class="btn-row">
                  <span class="badge">${esc(ws.agency_name)}</span>
                  <span class="badge">${esc(ws.status)}</span>
                  ${ws.is_escalated ? `<span class="badge badge-warn">Escalated</span>` : ""}
                </div>
              </div>
              ${ws.consulta_deadline_at ? `<div class="error error-callout" role="alert"><strong>P.D. 1529 § 117 Consulta Deadline:</strong> <span class="tabular">${esc(formatManilaDateTime(ws.consulta_deadline_at))}</span></div>` : ""}
              <p class="muted">${ws.file_ref ? esc(ws.file_ref) + " · " : ""}Ref: ${esc(ws.official_reference_no || "None")} · Due: <span class="tabular">${esc(ws.due_date ? formatManilaDateTime(ws.due_date, { dateOnly: true }) : "Unset")}</span></p>
              <div class="btn-row">
                ${tplOptions ? `<select aria-label="Philippine agency template" data-tpl-select="${esc(ws.id)}">${tplOptions}</select><button type="button" class="btn secondary" data-apply-tpl="${esc(ws.id)}">Apply PH Template</button>` : ""}
                <button type="button" class="btn secondary" data-log-consulta="${esc(ws.id)}">Log RD Denial (5-Day Consulta)</button>
              </div>
            </article>`
            )
            .join("")
        : `<p class="muted">No agency workstreams yet.</p>`;

      payEl.innerHTML = payments.length
        ? payments
            .map(
              (p) => `
            <article class="ops-item">
              <strong>${esc(String(p.fee_category || "fee").toUpperCase())} — <span class="tabular">${formatPesos(p.amount_centavos)}</span></strong>
              <p class="muted">OR #<span class="tabular">${esc(p.or_number)}</span> · ${esc(p.agency_name)} · Paid <span class="tabular">${esc(formatManilaDateTime(p.paid_on, { dateOnly: true }) || p.paid_on)}</span></p>
            </article>`
            )
            .join("")
        : `<p class="muted">No government payments recorded yet.</p>`;
    } catch (err) {
      const msg = err?.message || "We could not load agency workstreams right now. Please try again.";
      listEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-ws" });
      payEl.innerHTML = `<p class="muted">Recorded receipts unavailable until workstreams reconnect.</p>`;
      if (paySubmit) paySubmit.disabled = true;
      setStatus(msg, true);
    }
  }

  container.querySelector('[data-form="ws-create"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const fd = new FormData(form);
    const caseId = String(fd.get("case_id") || "").trim();
    if (!caseId) {
      setStatus("Please select a matter before creating an agency workstream.", true);
      return;
    }
    try {
      await apiCall({
        op: "ops.workstream.create",
        scope,
        caseId,
        title: String(fd.get("title") || "").trim(),
        agencyName: String(fd.get("agency_name") || "").trim(),
        agencyType: String(fd.get("agency_type") || "other"),
        dueDate: String(fd.get("due_date") || "").trim() || null,
      });
      form.reset();
      await loadAll();
      setStatus("Agency workstream created.");
    } catch (err) {
      setStatus(err?.message || "Could not create the agency workstream.", true);
    }
  });

  container.querySelector('[data-form="ws-payment"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const fd = new FormData(form);
    const workstreamId = String(fd.get("workstream_id") || "").trim();
    if (!workstreamId || paySubmit?.disabled) {
      setStatus("Create and select an agency workstream before recording an Official Receipt.", true);
      return;
    }
    try {
      await apiCall({
        op: "ops.workstream.payment_add",
        scope,
        workstreamId,
        feeCategory: String(fd.get("fee_category") || "other_gov_fee"),
        amount: String(fd.get("amount") || "").trim(),
        orNumber: String(fd.get("or_number") || "").trim(),
        paidOn: String(fd.get("paid_on") || "").trim(),
        agencyName: String(fd.get("agency_name") || "").trim(),
      });
      form.reset();
      await loadAll();
      setStatus("Official Receipt recorded.");
    } catch (err) {
      setStatus(err?.message || "Could not record the Official Receipt.", true);
    }
  });

  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    try {
      if (btn.dataset.action === "refresh-ws" || btn.dataset.retryAction === "refresh-ws") {
        await loadAll();
        if (!statusEl.querySelector(".error-callout")) setStatus("Workstreams refreshed.");
      } else if (btn.dataset.applyTpl) {
        const sel = container.querySelector(`[data-tpl-select="${btn.dataset.applyTpl}"]`);
        await apiCall({
          op: "ops.workstream.apply_template",
          scope,
          workstreamId: btn.dataset.applyTpl,
          templateKey: sel?.value || "bir_ecar_transfer",
        });
        await loadAll();
        setStatus("Philippine agency template applied and pinned.");
      } else if (btn.dataset.logConsulta) {
        const res = await apiCall({
          op: "ops.workstream.exception",
          scope,
          workstreamId: btn.dataset.logConsulta,
          exceptionType: "rd_denial_consulta",
          severity: "critical",
          summary: "Registry of Deeds denial/refusal logged for P.D. 1529 Sec. 117 5-day Consulta review.",
        });
        await loadAll();
        setStatus(res?.result?.statutory_warning || "P.D. 1529 § 117 Consulta exception escalated.");
      }
    } catch (err) {
      setStatus(err?.message || "Workstream action failed. Please try again.", true);
    }
  });

  loadAll();
}
