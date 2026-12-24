// Paralegal Daily Workspace & "Capture Once, Promote Upward" Client Update Draft UI
// Preserves Rullan-Borromeo Law typography and portal.css / office-workday.css classes.

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderParalegalWorkspace(container, { scope, membership, apiCall, onNotify }) {
  if (!container) return;
  const caps = membership?.capabilities || {};
  const canApprove = Boolean(caps.can_publish_client_releases);

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="paralegal-workspace">
      <div class="panel-head">
        <div>
          <p class="eyebrow">Nomothea Operations</p>
          <h2>Today's Desk &amp; Paralegal Queue</h2>
        </div>
        <button type="button" class="btn secondary" data-action="refresh-today">Refresh</button>
      </div>
      <div class="ops-status" data-role="status" aria-live="polite"></div>
      <div class="ops-grid">
        <div class="card">
          <h3>Assigned Daily Orders</h3>
          <div data-role="orders-list"><p class="muted">Loading daily orders...</p></div>
        </div>
        <div class="card">
          <h3>Active Deadlines (Lawyer Approval Gate)</h3>
          <div data-role="deadlines-list"><p class="muted">Loading deadlines...</p></div>
        </div>
      </div>
      <div class="card" style="margin-top:1rem;">
        <h3>Client Update Drafts ("Capture Once, Promote Upward")</h3>
        <form data-form="client-draft" class="stack-form">
          <div class="field-row">
            <label>Matter ID (UUID) <input name="case_id" required placeholder="Matter UUID" /></label>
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
          <label>Client-Safe Summary <textarea name="body" required rows="3" maxlength="10000" placeholder="Factual update for supervising lawyer review before client release..."></textarea></label>
          <label class="checkbox-row"><input type="checkbox" name="client_action_required" /> Requires client action / document submission</label>
          <button type="submit" class="btn primary">Submit Draft for Lawyer Approval</button>
        </form>
        <div data-role="drafts-list" style="margin-top:1rem;"><p class="muted">Loading pending client drafts...</p></div>
      </div>
    </section>
  `;

  const statusEl = container.querySelector('[data-role="status"]');
  const ordersEl = container.querySelector('[data-role="orders-list"]');
  const deadlinesEl = container.querySelector('[data-role="deadlines-list"]');
  const draftsEl = container.querySelector('[data-role="drafts-list"]');

  const setStatus = (msg, isErr = false) => {
    statusEl.textContent = msg;
    statusEl.className = isErr ? "ops-status error" : "ops-status";
    if (onNotify) onNotify(msg, isErr);
  };

  async function loadAll() {
    try {
      const [todayRes, draftsRes] = await Promise.all([
        apiCall({ op: "ops.paralegal.today", scope }),
        apiCall({ op: "ops.client_draft.list", scope })
      ]);
      const today = todayRes?.result || {};
      const orders = Array.isArray(today.my_orders) && today.my_orders.length ? today.my_orders : (today.all_assigned_orders || []);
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
                <p class="muted">${esc(o.file_ref || "")} — ${esc(o.case_title || "")}</p>
                <p>${esc(o.instruction_text)}</p>
              </div>
              <div class="btn-row">
                ${o.status === "issued" ? `<button type="button" class="btn secondary" data-ack="${esc(o.id)}">Acknowledge</button>` : ""}
                ${["issued", "acknowledged", "in_progress"].includes(o.status) ? `<button type="button" class="btn primary" data-complete="${esc(o.id)}">Mark Completed</button>` : ""}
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
              <strong>${esc(d.deadline_type)} — Due ${esc(d.proposed_due_date)}</strong>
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
      setStatus(err?.message || "Could not load operations queue.", true);
    }
  }

  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    try {
      if (btn.dataset.action === "refresh-today") {
        await loadAll();
        setStatus("Operations queue refreshed.");
      } else if (btn.dataset.ack) {
        await apiCall({ op: "ops.order.acknowledge", scope, orderId: btn.dataset.ack, note: "Acknowledged from Paralegal Today Desk" });
        setStatus("Daily order acknowledged.");
        await loadAll();
      } else if (btn.dataset.complete) {
        await apiCall({ op: "ops.order.update", scope, orderId: btn.dataset.complete, status: "completed", note: "Completed from Paralegal Today Desk" });
        setStatus("Daily order marked completed.");
        await loadAll();
      } else if (btn.dataset.approveDeadline) {
        await apiCall({
          op: "ops.deadline.approve",
          scope,
          computationId: btn.dataset.approveDeadline,
          expectedPayloadSha256: btn.dataset.sha,
          note: "Approved by supervising lawyer"
        });
        setStatus("Deadline approved.");
        await loadAll();
      } else if (btn.dataset.approveDraft) {
        await apiCall({
          op: "ops.client_draft.approve",
          scope,
          draftId: btn.dataset.approveDraft,
          confirmed: true,
          reviewNote: "Approved and published to client portal"
        });
        setStatus("Client update published.");
        await loadAll();
      } else if (btn.dataset.rejectDraft) {
        await apiCall({
          op: "ops.client_draft.reject",
          scope,
          draftId: btn.dataset.rejectDraft,
          reviewNote: "Needs revision before client release"
        });
        setStatus("Client update draft rejected.");
        await loadAll();
      }
    } catch (err) {
      setStatus(err?.message || "Action failed.", true);
    }
  });

  const draftForm = container.querySelector('[data-form="client-draft"]');
  draftForm?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(draftForm);
    try {
      await apiCall({
        op: "ops.client_draft.create",
        scope,
        caseId: String(fd.get("case_id") || "").trim(),
        releaseKind: String(fd.get("release_kind") || "update"),
        title: String(fd.get("title") || "").trim(),
        body: String(fd.get("body") || "").trim(),
        clientActionRequired: fd.get("client_action_required") === "on"
      });
      draftForm.reset();
      setStatus("Client update draft submitted for supervising lawyer approval.");
      await loadAll();
    } catch (err) {
      setStatus(err?.message || "Could not submit client draft.", true);
    }
  });

  loadAll();
}
