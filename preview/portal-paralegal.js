// Paralegal Daily Workspace & "Capture Once, Promote Upward" Client Update Draft UI
// Preserves Rullan-Borromeo Law typography and tokens.css / portal.css classes.
import { BRAND } from "./brand.js";
import {
  esc,
  resolveCapabilities,
  formatMatterOption,
  renderSearchablePicker,
  bindSearchablePickers,
  updateSearchablePicker,
  renderErrorAlert,
} from "./portal-pickers.js";

export function renderParalegalWorkspace(
  container,
  { scope, membership, apiCall, onNotify, matters = [], getMatters }
) {
  if (!container) return;
  const caps = resolveCapabilities(membership);
  const canApprove = Boolean(caps.can_publish_client_releases);
  const matterEmptyMessage = caps.can_author
    ? "No matters available yet. Open a matter in Intake first."
    : "No assigned matters yet. Ask a supervising lawyer to assign you to a matter before drafting client updates.";

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="paralegal-workspace">
      <div class="panel-head">
        <div>
          <p class="eyebrow">${esc(BRAND.opsEyebrow)}</p>
          <h2>Today’s Desk &amp; Paralegal Queue</h2>
        </div>
        <button type="button" class="btn secondary" data-action="refresh-today">Refresh</button>
      </div>
      <div class="ops-status" data-role="status" role="status" aria-live="polite"></div>
      <div class="ops-grid">
        <div class="card">
          <h3>Assigned Daily Orders</h3>
          <div data-role="orders-list"><p class="muted">Loading daily orders…</p></div>
        </div>
        <div class="card">
          <h3>Active Deadlines (Lawyer Approval Gate)</h3>
          <div data-role="deadlines-list"><p class="muted">Loading deadlines…</p></div>
        </div>
      </div>
      <div class="card ops-section-gap">
        <h3>Client Update Drafts (“Capture Once, Promote Upward”)</h3>
        <form data-form="client-draft" class="stack-form">
          <div class="field-row">
            ${renderSearchablePicker({
              pickerId: "paralegal-draft-matter",
              name: "case_id",
              label: "Matter",
              placeholder: "Choose a matter",
              searchPlaceholder: "Search by matter ref or client name…",
              emptyMessage: matterEmptyMessage,
              items: matters,
              formatLabel: formatMatterOption,
            })}
            <label>Kind
              <select name="release_kind">
                <option value="update">Status Update</option>
                <option value="milestone">Milestone</option>
                <option value="fee">Fee Notice</option>
                <option value="document">Document Notice</option>
              </select>
            </label>
          </div>
          <label>Client-Safe Heading <input name="title" required maxlength="160" placeholder="e.g. BIR ONETT Computation Filed" /></label>
          <label>Client-Safe Summary <textarea name="body" required rows="3" maxlength="10000" placeholder="Factual update for supervising lawyer review before client release…"></textarea></label>
          <label class="checkbox-row"><input type="checkbox" name="client_action_required" /><span>Requires client action / document submission</span></label>
          <button type="submit" class="btn primary" data-action="submit-client-draft" ${matters.length ? "" : "disabled"}>Submit Client Update Draft</button>
          <p class="muted">Client-facing draft only; requires an enrolled client recipient. Use Work Products &amp; Review for internal reports, research, agency submissions and working documents.</p>
        </form>
        <div data-role="drafts-list" class="ops-section-gap"><p class="muted">Loading pending client drafts…</p></div>
      </div>
    </section>
  `;

  bindSearchablePickers(container);

  const statusEl = container.querySelector('[data-role="status"]');
  const ordersEl = container.querySelector('[data-role="orders-list"]');
  const deadlinesEl = container.querySelector('[data-role="deadlines-list"]');
  const draftsEl = container.querySelector('[data-role="drafts-list"]');
  const draftSubmit = container.querySelector('[data-action="submit-client-draft"]');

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
      statusEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-today" });
    } else {
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      statusEl.textContent = msg;
    }
    if (onNotify) onNotify(msg, isErr);
  };

  function syncMatterPicker(liveMatters) {
    updateSearchablePicker(container, "paralegal-draft-matter", liveMatters, {
      placeholder: "Choose a matter",
      emptyMessage: matterEmptyMessage,
      formatLabel: formatMatterOption,
    });
    if (draftSubmit) draftSubmit.disabled = !Array.isArray(liveMatters) || liveMatters.length === 0;
  }

  async function loadAll(forceMatters = false) {
    setStatus("");
    try {
      const [todayRes, draftsRes, loadedMatters] = await Promise.all([
        apiCall({ op: "ops.paralegal.today", scope }),
        apiCall({ op: "ops.client_draft.list", scope }),
        typeof getMatters === "function"
          ? forceMatters === true
            ? getMatters(true)
            : getMatters()
          : Promise.resolve(matters),
      ]);
      if (Array.isArray(loadedMatters)) syncMatterPicker(loadedMatters);

      const today = todayRes?.result || {};
      const orders =
        Array.isArray(today.my_orders) && today.my_orders.length
          ? today.my_orders
          : today.all_assigned_orders || [];
      const deadlines = Array.isArray(today.deadlines) ? today.deadlines : [];
      const drafts = Array.isArray(draftsRes?.result) ? draftsRes.result : [];

      ordersEl.innerHTML = orders.length
        ? orders
            .map(
              (o) => `
            <article class="ops-item" data-order-id="${esc(o.id)}">
              <div>
                <strong>${esc(o.title)}</strong>
                <span class="badge">${esc(o.status)}</span>
                <p class="muted">${esc(o.file_ref || "")}${o.case_title ? " — " + esc(o.case_title) : ""}</p>
                <p>${esc(o.instruction_text)}</p>
              </div>
              <label class="field-label">Progress note / evidence
                <textarea data-order-note rows="2" maxlength="2000" placeholder="Record work completed, blockers, clarification needed or submission details…"></textarea>
              </label>
              <div class="btn-row">
                ${o.status === "issued" ? `<button type="button" class="btn secondary" data-ack="${esc(o.id)}">Acknowledge Instructions</button>` : ""}
                ${["acknowledged", "awaiting_clarification", "returned_for_correction"].includes(o.status) ? `<button type="button" class="btn secondary" data-start="${esc(o.id)}">Start / Resume Work</button>` : ""}
                ${["acknowledged", "in_progress"].includes(o.status) ? `<button type="button" class="btn secondary" data-clarify="${esc(o.id)}">Request Clarification</button><button type="button" class="btn primary" data-submit-review="${esc(o.id)}">Submit Work for Lawyer Review</button><button type="button" class="btn secondary" data-complete="${esc(o.id)}">Mark Completed</button>` : ""}
              </div>
            </article>`
            )
            .join("")
        : `<p class="muted">No active daily orders assigned.</p>`;

      deadlinesEl.innerHTML = deadlines.length
        ? deadlines
            .map(
              (d) => `
            <article class="ops-item">
              <strong>${esc(d.deadline_type)} — Due <span class="tabular">${esc(d.proposed_due_date)}</span></strong>
              <span class="badge">${esc(d.state)}</span>
              <p class="muted">${esc(d.governing_rule)} (${esc(d.calendar_version_code || "PH")})</p>
              ${
                canApprove && d.state === "pending_lawyer_approval"
                  ? `<button type="button" class="btn primary" data-approve-deadline="${esc(d.id)}" data-sha="${esc(d.payload_sha256)}">Approve Deadline (Lawyer)</button>`
                  : `<p class="muted">${d.state === "pending_lawyer_approval" ? "Awaiting supervising lawyer approval (CPRA)." : ""}</p>`
              }
            </article>`
            )
            .join("")
        : `<p class="muted">No deadline computations recorded.</p>`;

      draftsEl.innerHTML = drafts.length
        ? drafts
            .map(
              (d) => `
            <article class="ops-item">
              <strong>${esc(d.title)}</strong>
              <span class="badge">${esc(d.status)}</span>
              <p class="muted">${esc(d.file_ref || "")} · Drafted by ${esc(d.drafted_by_name || "Staff")}</p>
              <p>${esc(d.body)}</p>
              ${
                canApprove && d.status === "pending_lawyer_approval"
                  ? `<div class="btn-row">
                      <button type="button" class="btn primary" data-approve-draft="${esc(d.id)}">Approve &amp; Publish to Client</button>
                      <button type="button" class="btn secondary" data-reject-draft="${esc(d.id)}">Reject Draft</button>
                    </div>`
                  : ""
              }
            </article>`
            )
            .join("")
        : `<p class="muted">No client update drafts yet.</p>`;
    } catch (err) {
      const msg = err?.message || "We could not load today’s operations queue. Please try again.";
      ordersEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-today" });
      deadlinesEl.innerHTML = `<p class="muted">Deadlines unavailable until the queue reconnects.</p>`;
      draftsEl.innerHTML = `<p class="muted">Client update drafts unavailable until the queue reconnects.</p>`;
      setStatus(msg, true);
    }
  }

  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    try {
      if (btn.dataset.action === "refresh-today" || btn.dataset.retryAction === "refresh-today") {
        await loadAll(true);
        if (!statusEl.querySelector(".error-callout")) setStatus("Operations queue refreshed.");
      } else if (btn.dataset.ack) {
        await apiCall({
          op: "ops.order.acknowledge",
          scope,
          orderId: btn.dataset.ack,
          note: "Acknowledged from Paralegal Today Desk",
        });
        setStatus("Daily order acknowledged.");
        await loadAll();
      } else if (btn.dataset.start || btn.dataset.clarify || btn.dataset.submitReview || btn.dataset.complete) {
        const card = btn.closest("[data-order-id]");
        const note = String(card?.querySelector("[data-order-note]")?.value || "").trim();
        const orderId = btn.dataset.start || btn.dataset.clarify || btn.dataset.submitReview || btn.dataset.complete;
        const status = btn.dataset.start ? "in_progress"
          : btn.dataset.clarify ? "awaiting_clarification"
          : btn.dataset.submitReview ? "submitted_for_review"
          : "completed";
        if (["awaiting_clarification", "submitted_for_review", "completed"].includes(status) && note.length < 3) {
          setStatus("Add a clear progress note or completion evidence before requesting clarification, submitting work for review, or completing the order.", true);
          return;
        }
        await apiCall({
          op: "ops.order.update",
          scope,
          orderId,
          status,
          note: note || "Work started from Paralegal Today Desk",
          completionEvidence: status === "completed" ? note.slice(0, 500) : null,
        });
        setStatus(status === "in_progress" ? "Work marked in progress."
          : status === "awaiting_clarification" ? "Clarification requested from the supervising Lawyer."
          : status === "submitted_for_review" ? "Work submitted for Lawyer review."
          : "Daily order marked completed.");
        await loadAll();
      } else if (btn.dataset.approveDeadline) {
        await apiCall({
          op: "ops.deadline.approve",
          scope,
          computationId: btn.dataset.approveDeadline,
          expectedPayloadSha256: btn.dataset.sha,
          note: "Approved by supervising lawyer",
        });
        setStatus("Deadline approved.");
        await loadAll();
      } else if (btn.dataset.approveDraft) {
        await apiCall({
          op: "ops.client_draft.approve",
          scope,
          draftId: btn.dataset.approveDraft,
          confirmed: true,
          reviewNote: "Approved and published to client portal",
        });
        setStatus("Client update published.");
        await loadAll();
      } else if (btn.dataset.rejectDraft) {
        await apiCall({
          op: "ops.client_draft.reject",
          scope,
          draftId: btn.dataset.rejectDraft,
          reviewNote: "Needs revision before client release",
        });
        setStatus("Client update draft rejected.");
        await loadAll();
      }
    } catch (err) {
      setStatus(err?.message || "That action could not be completed. Please try again.", true);
    }
  });

  const draftForm = container.querySelector('[data-form="client-draft"]');
  draftForm?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(draftForm);
    const caseId = String(fd.get("case_id") || "").trim();
    if (!caseId || draftSubmit?.disabled) {
      setStatus("No assigned matter is available. Ask a supervising Lawyer to assign one before submitting a client update draft.", true);
      return;
    }
    try {
      await apiCall({
        op: "ops.client_draft.create",
        scope,
        caseId,
        releaseKind: String(fd.get("release_kind") || "update"),
        title: String(fd.get("title") || "").trim(),
        body: String(fd.get("body") || "").trim(),
        clientActionRequired: fd.get("client_action_required") === "on",
      });
      draftForm.reset();
      setStatus("Client update draft submitted for supervising lawyer approval.");
      await loadAll();
    } catch (err) {
      const message = String(err?.message || "Could not submit the client update draft.");
      setStatus(message.includes("no linked client recipient")
        ? "This matter has no enrolled client recipient. Save the work as an internal item in Work Products & Review; do not create a client account just to bypass this gate."
        : message, true);
    }
  });

  loadAll();
}
