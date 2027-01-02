// Paralegal Daily Workspace & "Capture Once, Promote Upward" Client Update Draft UI
// Preserves Rullan-Borromeo Law typography and tokens.css / portal.css classes.
import { BRAND } from "./brand.js";
import {
  esc,
  formatManilaDateTime,
  resolveCapabilities,
  formatMatterOption,
  renderSearchablePicker,
  bindSearchablePickers,
  updateSearchablePicker,
  renderErrorAlert,
} from "./portal-pickers.js";

const ORDER_STATUS_LABELS = {
  draft: "Draft",
  issued: "Issued",
  acknowledged: "Acknowledged",
  in_progress: "In progress",
  awaiting_clarification: "Awaiting clarification",
  submitted_for_review: "Submitted for Lawyer review",
  returned_for_correction: "Revision requested",
  revision_requested: "Revision requested",
  resubmitted: "Resubmitted for review",
  completed: "Completed",
  cancelled: "Cancelled",
};

const ORDER_UPDATE_LABELS = {
  created: "Created",
  issued: "Issued",
  revised: "Revised",
  acknowledged: "Acknowledged",
  progress: "Progress update",
  clarification_requested: "Clarification requested",
  clarification_answered: "Clarification answered",
  submitted_for_review: "Submitted for review",
  returned_for_correction: "Revision requested",
  revision_requested: "Revision requested",
  resubmitted: "Resubmitted",
  completed: "Completed",
  cancelled: "Cancelled",
  attachment_added: "Attachment added",
};

const DOCKET_KIND_LABELS = {
  task: "Task",
  deadline: "Deadline",
  hearing: "Hearing",
};

const DOCKET_STATE_LABELS = {
  proposed: "Proposed",
  confirmed: "Confirmed",
  done: "Completed",
  completed: "Completed",
  open: "Open",
};

function orderStatusLabel(status) {
  return ORDER_STATUS_LABELS[status] || String(status || "issued").replace(/_/g, " ");
}

function orderBadgeClass(status) {
  if (status === "completed") return "badge badge-live";
  if (["awaiting_clarification", "returned_for_correction", "revision_requested"].includes(status)) {
    return "badge badge-warn";
  }
  return "badge";
}

function docketBadgeClass(state) {
  if (state === "confirmed" || state === "done" || state === "completed") return "badge badge-live";
  if (state === "proposed") return "badge badge-warn";
  return "badge";
}

function renderAssignees(order) {
  const list = Array.isArray(order?.assignees) ? order.assignees : [];
  if (!list.length) return "Unassigned";
  return list
    .map((a) => {
      const name = String(a?.display_name || "Staff").trim();
      const email = String(a?.email || "").trim();
      return email && email.toLowerCase() !== name.toLowerCase() ? `${name} (${email})` : name || email;
    })
    .join(", ");
}

function renderAckStatus(order) {
  const list = Array.isArray(order?.assignees) ? order.assignees : [];
  const acked = list.filter((a) => a?.acknowledged_at);
  if (acked.length) {
    return `Acknowledged ${formatManilaDateTime(acked[0].acknowledged_at)}`;
  }
  if (["acknowledged", "in_progress", "submitted_for_review", "resubmitted", "completed"].includes(order?.status)) {
    return "Acknowledged";
  }
  return "Pending acknowledgment";
}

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
          <h3>Assigned Docket &amp; Tasks</h3>
          <div data-role="docket-tasks-list"><p class="muted">Loading docket tasks…</p></div>
        </div>
      </div>
      <div class="card ops-section-gap">
        <h3>Active Deadlines (Lawyer Approval Gate)</h3>
        <div data-role="deadlines-list"><p class="muted">Loading deadlines…</p></div>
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
          <p class="muted">Drafts go to the supervising lawyer first. Matters without an enrolled client account stay as internal pre-portal drafts until a client is enrolled and a lawyer publishes. Use Work Products &amp; Review for internal reports, research, agency submissions and working documents.</p>
        </form>
        <div data-role="drafts-list" class="ops-section-gap"><p class="muted">Loading pending client drafts…</p></div>
      </div>
    </section>
  `;

  bindSearchablePickers(container);

  const statusEl = container.querySelector('[data-role="status"]');
  const ordersEl = container.querySelector('[data-role="orders-list"]');
  const docketTasksEl = container.querySelector('[data-role="docket-tasks-list"]');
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

  function renderMatterAction(caseId) {
    if (!caseId) return "";
    if (canApprove) {
      return `<a class="office-link" href="#matter/${esc(caseId)}">Open matter <span aria-hidden="true">→</span></a>`;
    }
    return `<button type="button" class="btn secondary" data-select-draft-matter="${esc(caseId)}">Draft update for matter</button>`;
  }

  function renderDocketTaskCard(t) {
    const dueLabel = t.due ? formatManilaDateTime(t.due, { dateOnly: true }) || t.due : "No due date set";
    const kindLabel = DOCKET_KIND_LABELS[t.kind] || String(t.kind || "Task");
    const stateLabel = DOCKET_STATE_LABELS[t.state] || String(t.state || "Open").replace(/_/g, " ");
    return `
      <article class="ops-item" data-docket-task-id="${esc(t.id)}">
        <div class="intake-row-top">
          <strong>${esc(t.label)}</strong>
          <span class="${docketBadgeClass(t.state)}">${esc(stateLabel)}</span>
        </div>
        <dl class="order-meta-grid">
          <div><dt>Matter</dt><dd>${esc(t.file_ref || "Matter")}${t.case_title ? " — " + esc(t.case_title) : ""}</dd></div>
          <div><dt>Type</dt><dd>${esc(kindLabel)}</dd></div>
          <div><dt>Due</dt><dd class="tabular">${esc(dueLabel)}</dd></div>
          ${t.source ? `<div><dt>Source</dt><dd>${esc(t.source)}</dd></div>` : ""}
        </dl>
        <div class="btn-row">${renderMatterAction(t.case_id)}</div>
      </article>
    `;
  }

  function renderOrderCard(o) {
    const dueLabel = o.deadline_at ? formatManilaDateTime(o.deadline_at) : "No due date set";
    const updates = Array.isArray(o.updates) ? o.updates : [];
    const terminal = ["completed", "cancelled"].includes(o.status);
    const needsRevision = ["returned_for_correction", "revision_requested"].includes(o.status);
    const awaitingReview = ["submitted_for_review", "resubmitted"].includes(o.status);

    const actions = [];
    if (o.status === "issued") {
      actions.push(`<button type="button" class="btn primary" data-ack="${esc(o.id)}">Acknowledge Instructions</button>`);
    }
    if (["acknowledged", "awaiting_clarification", "returned_for_correction", "revision_requested"].includes(o.status)) {
      actions.push(`<button type="button" class="btn secondary" data-start="${esc(o.id)}">${o.status === "awaiting_clarification" && canApprove ? "Answer &amp; Resume Work" : "Start / Resume Work"}</button>`);
    }
    if (["acknowledged", "in_progress"].includes(o.status) && !canApprove) {
      actions.push(`<button type="button" class="btn secondary" data-clarify="${esc(o.id)}">Request Clarification</button>`);
    }
    if (o.status === "in_progress") {
      actions.push(`<button type="button" class="btn primary" data-submit-review="${esc(o.id)}">Submit for Lawyer Review</button>`);
    }
    if (needsRevision) {
      actions.push(`<button type="button" class="btn primary" data-resubmit="${esc(o.id)}">Resubmit for Lawyer Review</button>`);
    }
    if (canApprove && awaitingReview) {
      actions.push(`<button type="button" class="btn secondary" data-request-revision="${esc(o.id)}">Request Revision</button>`);
    }
    if (canApprove && (awaitingReview || o.status === "in_progress")) {
      actions.push(`<button type="button" class="btn primary" data-complete="${esc(o.id)}">Mark Completed</button>`);
    }

    return `
      <article class="ops-item" data-order-id="${esc(o.id)}">
        <div class="intake-row-top">
          <strong>${esc(o.title)}</strong>
          <span class="${orderBadgeClass(o.status)}">${esc(orderStatusLabel(o.status))}</span>
        </div>
        <dl class="order-meta-grid">
          <div><dt>Matter</dt><dd>${esc(o.file_ref || "Matter")}${o.case_title ? " — " + esc(o.case_title) : ""}</dd></div>
          <div><dt>Assigned to</dt><dd>${esc(renderAssignees(o))}</dd></div>
          <div><dt>Due (Asia/Manila)</dt><dd class="tabular">${esc(dueLabel)}</dd></div>
          <div><dt>Acknowledgment</dt><dd>${esc(renderAckStatus(o))}</dd></div>
        </dl>
        <p class="office-entry-body">${esc(o.instruction_text)}</p>
        ${
          !terminal && actions.length
            ? `<label class="field-label">Progress note / evidence
                <textarea data-order-note rows="2" maxlength="2000" placeholder="Record work completed, blockers, clarification needed or review instructions…"></textarea>
              </label>
              <div class="btn-row">${actions.join("")}${renderMatterAction(o.case_id)}</div>`
            : `<div class="btn-row">${renderMatterAction(o.case_id)}</div>`
        }
        ${
          updates.length
            ? `<details class="order-history">
                <summary>Order activity history (${updates.length})</summary>
                <ol>
                  ${updates
                    .map(
                      (u) =>
                        `<li><strong>${esc(ORDER_UPDATE_LABELS[u.update_type] || u.update_type)}</strong> · <span class="muted">${esc(u.actor_name || "Staff")} · <span class="tabular">${esc(formatManilaDateTime(u.created_at))}</span></span>${u.note ? ` — ${esc(u.note)}` : ""}</li>`
                    )
                    .join("")}
                </ol>
              </details>`
            : ""
        }
      </article>
    `;
  }

  async function loadAll(forceMatters = false) {
    setStatus("");
    try {
      const [todaySettled, draftsSettled, mattersSettled] = await Promise.allSettled([
        apiCall({ op: "ops.paralegal.today", scope }),
        apiCall({ op: "ops.client_draft.list", scope }),
        typeof getMatters === "function"
          ? forceMatters === true
            ? getMatters(true)
            : getMatters()
          : Promise.resolve(matters),
      ]);
      const loadedMatters = mattersSettled.status === "fulfilled" ? mattersSettled.value : null;
      if (Array.isArray(loadedMatters)) syncMatterPicker(loadedMatters);

      const errors = [];

      if (todaySettled.status === "fulfilled") {
        const today = todaySettled.value?.result || {};
        const orders =
          Array.isArray(today.my_orders) && today.my_orders.length
            ? today.my_orders
            : today.all_assigned_orders || [];
        const docketTasks = Array.isArray(today.docket_tasks) ? today.docket_tasks : [];
        const deadlines = Array.isArray(today.deadlines) ? today.deadlines : [];

        ordersEl.innerHTML = orders.length
          ? orders.map(renderOrderCard).join("")
          : `<p class="muted">No active daily orders assigned.</p>`;

        docketTasksEl.innerHTML = docketTasks.length
          ? docketTasks.map(renderDocketTaskCard).join("")
          : `<p class="muted">No docket tasks assigned on your matters yet.</p>`;

        deadlinesEl.innerHTML = deadlines.length
          ? deadlines
              .map(
                (d) => `
            <article class="ops-item">
              <strong>${esc(d.deadline_type)} — Due <span class="tabular">${esc(formatManilaDateTime(d.proposed_due_date, { dateOnly: true }) || d.proposed_due_date)}</span></strong>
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
      } else {
        const todayMsg = todaySettled.reason?.message || "We could not load today’s operations queue. Please try again.";
        errors.push(todayMsg);
        ordersEl.innerHTML = renderErrorAlert(todayMsg, { retryAction: "refresh-today" });
        docketTasksEl.innerHTML = `<p class="muted">Docket tasks unavailable until the queue reconnects.</p>`;
        deadlinesEl.innerHTML = `<p class="muted">Deadlines unavailable until the queue reconnects.</p>`;
      }

      if (draftsSettled.status === "fulfilled") {
        const drafts = Array.isArray(draftsSettled.value?.result) ? draftsSettled.value.result : [];
        draftsEl.innerHTML = drafts.length
          ? drafts
              .map((d) => {
                const prePortal = d.has_client_recipient === false;
                return `
            <article class="ops-item">
              <div class="intake-row-top">
                <strong>${esc(d.title)}</strong>
                <div class="badge-group">
                  <span class="badge">${esc(d.status)}</span>
                  ${prePortal ? `<span class="badge badge-warn">Pre-portal draft</span>` : ""}
                </div>
              </div>
              <p class="muted">${esc(d.file_ref || "")} · Drafted by ${esc(d.drafted_by_name || "Staff")}${d.created_at ? ` · <span class="tabular">${esc(formatManilaDateTime(d.created_at))}</span>` : ""}</p>
              <p>${esc(d.body)}</p>
              ${
                prePortal && d.status === "pending_lawyer_approval"
                  ? `<p class="muted">No client portal account linked yet. Saved for lawyer review; enroll a client recipient on this matter before publishing.</p>`
                  : ""
              }
              ${
                canApprove && d.status === "pending_lawyer_approval"
                  ? `<div class="btn-row">
                      <button type="button" class="btn primary" data-approve-draft="${esc(d.id)}" ${prePortal ? "disabled" : ""}>Approve &amp; Publish to Client</button>
                      <button type="button" class="btn secondary" data-reject-draft="${esc(d.id)}">Reject Draft</button>
                    </div>`
                  : ""
              }
            </article>`;
              })
              .join("")
          : `<p class="muted">No client update drafts yet.</p>`;
      } else {
        const draftMsg = draftsSettled.reason?.message || "Client update drafts could not be loaded right now.";
        errors.push(draftMsg);
        draftsEl.innerHTML = renderErrorAlert(draftMsg, { retryAction: "refresh-today" });
      }

      if (mattersSettled.status === "rejected" && !errors.length) {
        errors.push(mattersSettled.reason?.message || "Could not load assigned matters.");
      }

      if (errors.length) setStatus(errors[0], true);
    } catch (err) {
      const msg = err?.message || "We could not load today’s operations queue. Please try again.";
      ordersEl.innerHTML = renderErrorAlert(msg, { retryAction: "refresh-today" });
      docketTasksEl.innerHTML = `<p class="muted">Docket tasks unavailable until the queue reconnects.</p>`;
      deadlinesEl.innerHTML = `<p class="muted">Deadlines unavailable until the queue reconnects.</p>`;
      draftsEl.innerHTML = `<p class="muted">Client update drafts unavailable until the queue reconnects.</p>`;
      setStatus(msg, true);
    }
  }

  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    try {
      if (btn.dataset.selectDraftMatter) {
        const select = container.querySelector('[data-picker-select="paralegal-draft-matter"]');
        const form = container.querySelector('[data-form="client-draft"]');
        if (select) {
          select.value = btn.dataset.selectDraftMatter;
        }
        form?.scrollIntoView?.({ behavior: "smooth", block: "start" });
        form?.querySelector('input[name="title"]')?.focus?.();
        return;
      }
      if (btn.dataset.action === "refresh-today" || btn.dataset.retryAction === "refresh-today") {
        await loadAll(true);
        if (!statusEl.querySelector(".error-callout")) setStatus("Operations queue refreshed.");
      } else if (btn.dataset.ack) {
        const card = btn.closest("[data-order-id]");
        const note = String(card?.querySelector("[data-order-note]")?.value || "").trim();
        await apiCall({
          op: "ops.order.acknowledge",
          scope,
          orderId: btn.dataset.ack,
          note: note || "Acknowledged from Paralegal Today Desk",
        });
        setStatus("Daily order acknowledged.");
        await loadAll();
      } else if (
        btn.dataset.start ||
        btn.dataset.clarify ||
        btn.dataset.submitReview ||
        btn.dataset.resubmit ||
        btn.dataset.requestRevision ||
        btn.dataset.complete
      ) {
        const card = btn.closest("[data-order-id]");
        const note = String(card?.querySelector("[data-order-note]")?.value || "").trim();
        const orderId =
          btn.dataset.start ||
          btn.dataset.clarify ||
          btn.dataset.submitReview ||
          btn.dataset.resubmit ||
          btn.dataset.requestRevision ||
          btn.dataset.complete;
        const status = btn.dataset.start
          ? "in_progress"
          : btn.dataset.clarify
            ? "awaiting_clarification"
            : btn.dataset.submitReview
              ? "submitted_for_review"
              : btn.dataset.resubmit
                ? "resubmitted"
                : btn.dataset.requestRevision
                  ? "revision_requested"
                  : "completed";
        if (["awaiting_clarification", "resubmitted", "revision_requested", "submitted_for_review", "completed"].includes(status) && note.length < 3) {
          setStatus("Add a clear progress note, revision instruction, or completion evidence before continuing.", true);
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
        setStatus(
          status === "in_progress"
            ? "Work marked in progress."
            : status === "awaiting_clarification"
              ? "Clarification requested from the supervising Lawyer."
              : status === "submitted_for_review"
                ? "Work submitted for Lawyer review."
                : status === "resubmitted"
                  ? "Revised work resubmitted for Lawyer review."
                  : status === "revision_requested"
                    ? "Revision requested from the assigned Paralegal."
                    : "Daily order marked completed."
        );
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
      const res = await apiCall({
        op: "ops.client_draft.create",
        scope,
        caseId,
        releaseKind: String(fd.get("release_kind") || "update"),
        title: String(fd.get("title") || "").trim(),
        body: String(fd.get("body") || "").trim(),
        clientActionRequired: fd.get("client_action_required") === "on",
      });
      draftForm.reset();
      const prePortal = res?.result?.has_client_recipient === false;
      setStatus(
        prePortal
          ? "Pre-portal client update draft saved for supervising lawyer review. It cannot be published until a client account is enrolled."
          : "Client update draft submitted for supervising lawyer approval."
      );
      await loadAll();
    } catch (err) {
      const message = String(err?.message || "Could not submit the client update draft.");
      setStatus(
        message.includes("no linked client recipient")
          ? "This matter has no enrolled client recipient. Save the work as an internal item in Work Products & Review; do not create a client account just to bypass this gate."
          : message,
        true
      );
    }
  });

  loadAll();
}
