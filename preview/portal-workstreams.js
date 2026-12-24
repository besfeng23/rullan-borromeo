// Multi-Agency Workstreams, PH Agency Templates, Official Receipt (OR) Ledger,
// and P.D. 1529 § 117 5-Day Consulta Exception Escalation UI.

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

export function renderWorkstreamsWorkspace(container, { scope, apiCall, onNotify }) {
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
      <div class="ops-status" data-role="ws-status" aria-live="polite"></div>

      <div class="ops-grid">
        <div class="card">
          <h3>Create Agency Workstream</h3>
          <form data-form="ws-create" class="stack-form">
            <label>Matter ID (UUID) <input name="case_id" required placeholder="Matter UUID" /></label>
            <label>Workstream Title <input name="title" required maxlength="180" placeholder="e.g. BIR RDO 39 eCAR Application" /></label>
            <div class="field-row">
              <label>Agency Name <input name="agency_name" required maxlength="140" placeholder="BIR RDO 39 Quezon City" /></label>
              <label>Agency Type
                <select name="agency_type">
                  <option value="bir">BIR</option>
                  <option value="lgu">LGU</option>
                  <option value="rd">Registry of Deeds</option>
                  <option value="sec">SEC</option>
                  <option value="court">Court</option>
                  <option value="other">Other</option>
                </select>
              </label>
            </div>
            <label>Due Date <input type="date" name="due_date" /></label>
            <button type="submit" class="btn primary">Create Workstream</button>
          </form>
        </div>

        <div class="card">
          <h3>Record Government Fee / Official Receipt</h3>
          <form data-form="ws-payment" class="stack-form">
            <label>Workstream ID (UUID) <input name="workstream_id" required placeholder="Workstream UUID" /></label>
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
              <label>Amount (PHP) <input name="amount" required placeholder="15000.00" /></label>
            </div>
            <div class="field-row">
              <label>Official Receipt # <input name="or_number" required maxlength="80" placeholder="OR-2026-001234" /></label>
              <label>Date Paid <input type="date" name="paid_on" required /></label>
            </div>
            <label>Agency / Bank <input name="agency_name" required maxlength="140" placeholder="Landbank / City Treasurer" /></label>
            <button type="submit" class="btn primary">Record Official Receipt</button>
          </form>
        </div>
      </div>

      <div class="card" style="margin-top:1rem;">
        <h3>Active Workstreams</h3>
        <div data-role="ws-list"><p class="muted">Loading workstreams...</p></div>
      </div>

      <div class="card" style="margin-top:1rem;">
        <h3>Recorded Official Receipts</h3>
        <div data-role="pay-list"><p class="muted">Loading payments...</p></div>
      </div>
    </section>
  `;

  const statusEl = container.querySelector('[data-role="ws-status"]');
  const listEl = container.querySelector('[data-role="ws-list"]');
  const payEl = container.querySelector('[data-role="pay-list"]');

  const setStatus = (msg, isErr = false) => {
    statusEl.textContent = msg;
    statusEl.className = isErr ? "ops-status error" : "ops-status";
    if (onNotify) onNotify(msg, isErr);
  };

  let templates = [];

  async function loadAll() {
    try {
      const [wsRes, tplRes, payRes] = await Promise.all([
        apiCall({ op: "ops.workstream.list", scope }),
        apiCall({ op: "ops.workstream.templates", scope }),
        apiCall({ op: "ops.workstream.payment_list", scope })
      ]);
      const items = Array.isArray(wsRes?.result) ? wsRes.result : [];
      templates = Array.isArray(tplRes?.result) ? tplRes.result : [];
      const payments = Array.isArray(payRes?.result) ? payRes.result : [];

      const tplOptions = templates
        .map((t) => `<option value="${esc(t.template_key)}">${esc(t.agency_code)} — ${esc(t.title)} (${esc(t.version_code)})</option>`)
        .join("");

      listEl.innerHTML = items.length
        ? items
            .map(
              (ws) => `
            <article class="ops-item">
              <strong>${esc(ws.title)}</strong>
              <span class="badge">${esc(ws.agency_name)}</span>
              <span class="badge">${esc(ws.status)}</span>
              ${ws.is_escalated ? `<span class="badge error">Escalated</span>` : ""}
              ${ws.consulta_deadline_at ? `<p class="error"><strong>P.D. 1529 § 117 Consulta Deadline:</strong> ${esc(ws.consulta_deadline_at)}</p>` : ""}
              <p class="muted">ID: ${esc(ws.id)} · Ref: ${esc(ws.official_reference_no || "None")} · Due: ${esc(ws.due_date || "Unset")}</p>
              <div class="btn-row">
                <select data-tpl-select="${esc(ws.id)}">${tplOptions}</select>
                <button type="button" class="btn secondary" data-apply-tpl="${esc(ws.id)}">Apply PH Template</button>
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
              <strong>${esc(p.fee_category.toUpperCase())} — ${formatPesos(p.amount_centavos)}</strong>
              <p class="muted">OR #${esc(p.or_number)} · ${esc(p.agency_name)} · Paid ${esc(p.paid_on)}</p>
            </article>`
            )
            .join("")
        : `<p class="muted">No government payments recorded yet.</p>`;
    } catch (err) {
      setStatus(err?.message || "Could not load workstreams.", true);
    }
  }

  container.querySelector('[data-form="ws-create"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    try {
      await apiCall({
        op: "ops.workstream.create",
        scope,
        caseId: String(fd.get("case_id") || "").trim(),
        title: String(fd.get("title") || "").trim(),
        agencyName: String(fd.get("agency_name") || "").trim(),
        agencyType: String(fd.get("agency_type") || "other"),
        dueDate: String(fd.get("due_date") || "").trim() || null
      });
      ev.currentTarget.reset();
      setStatus("Agency workstream created.");
      await loadAll();
    } catch (err) {
      setStatus(err?.message || "Could not create workstream.", true);
    }
  });

  container.querySelector('[data-form="ws-payment"]')?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    try {
      await apiCall({
        op: "ops.workstream.payment_add",
        scope,
        workstreamId: String(fd.get("workstream_id") || "").trim(),
        feeCategory: String(fd.get("fee_category") || "other_gov_fee"),
        amount: String(fd.get("amount") || "").trim(),
        orNumber: String(fd.get("or_number") || "").trim(),
        paidOn: String(fd.get("paid_on") || "").trim(),
        agencyName: String(fd.get("agency_name") || "").trim()
      });
      ev.currentTarget.reset();
      setStatus("Official Receipt recorded.");
      await loadAll();
    } catch (err) {
      setStatus(err?.message || "Could not record payment.", true);
    }
  });

  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    try {
      if (btn.dataset.action === "refresh-ws") {
        await loadAll();
        setStatus("Workstreams refreshed.");
      } else if (btn.dataset.applyTpl) {
        const sel = container.querySelector(`[data-tpl-select="${btn.dataset.applyTpl}"]`);
        await apiCall({
          op: "ops.workstream.apply_template",
          scope,
          workstreamId: btn.dataset.applyTpl,
          templateKey: sel?.value || "bir_ecar_transfer"
        });
        setStatus("Philippine agency template applied and pinned.");
        await loadAll();
      } else if (btn.dataset.logConsulta) {
        const res = await apiCall({
          op: "ops.workstream.exception",
          scope,
          workstreamId: btn.dataset.logConsulta,
          exceptionType: "rd_denial_consulta",
          severity: "critical",
          summary: "Registry of Deeds denial/refusal logged for P.D. 1529 Sec. 117 5-day Consulta review."
        });
        setStatus(res?.result?.statutory_warning || "P.D. 1529 § 117 Consulta exception escalated.");
        await loadAll();
      }
    } catch (err) {
      setStatus(err?.message || "Workstream action failed.", true);
    }
  });

  loadAll();
}
