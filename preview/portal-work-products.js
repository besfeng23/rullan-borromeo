// Internal paralegal work products: save, submit, Lawyer review, revision, and internal approval.
// This workflow is deliberately separate from client-update drafts and client releases.
import {
  esc,
  formatManilaDateTime,
  formatMatterOption,
  renderSearchablePicker,
  bindSearchablePickers,
  updateSearchablePicker,
  renderErrorAlert,
  resolveCapabilities,
} from "./portal-pickers.js";

const TYPES = [
  ["field_report", "Field Report"],
  ["agency_submission", "Agency Submission"],
  ["research_memo", "Research Memo"],
  ["document_draft", "Working Document Draft"],
  ["internal_client_update", "Internal Client Update Draft"],
  ["other", "Other Work Product"],
];

const statusLabel = {
  draft: "Draft",
  submitted_for_review: "Awaiting Lawyer Review",
  revision_requested: "Revision Requested",
  approved_internal: "Approved Internally",
};

const eventLabel = {
  created: "Created",
  updated: "Updated",
  submitted_for_review: "Submitted for review",
  revision_requested: "Revision requested",
  approved_internal: "Approved internally",
};

export function renderWorkProductsWorkspace(
  container,
  { scope, membership, apiCall, onNotify, matters = [], getMatters }
) {
  if (!container) return;
  const caps = resolveCapabilities(membership);
  const isLawyer = Boolean(caps.can_author);
  let currentItems = [];
  let currentMatters = Array.isArray(matters) ? matters : [];

  container.innerHTML = `
    <section class="panel ops-panel" data-testid="paralegal-work-products">
      <div class="panel-head">
        <div>
          <p class="eyebrow">Matter-Scoped Internal Work</p>
          <h2>Work Products &amp; Lawyer Review</h2>
          <p class="muted">Prepare reports, research, agency submissions and working documents. These records remain internal and are never sent to clients by this workflow.</p>
        </div>
        <button type="button" class="btn secondary" data-action="refresh-products">Refresh</button>
      </div>
      <div class="ops-status" data-role="wp-status" role="status" aria-live="polite"></div>
      <div class="card">
        <h3>Prepare an Internal Work Product</h3>
        <form data-form="work-product" class="stack-form">
          <input type="hidden" name="id" value="" />
          ${renderSearchablePicker({
            pickerId: "work-product-matter",
            name: "case_id",
            label: "Assigned Matter",
            placeholder: "Choose an assigned matter",
            searchPlaceholder: "Search matter reference or title…",
            emptyMessage: "No assigned matters. Ask a supervising Lawyer to assign a matter.",
            items: currentMatters,
            formatLabel: formatMatterOption,
          })}
          <div class="field-row">
            <label>Work Product Type
              <select name="product_type" required>
                ${TYPES.map(([value,label]) => `<option value="${value}">${label}</option>`).join("")}
              </select>
            </label>
            <label>Heading
              <input name="title" required maxlength="160" placeholder="e.g. Registry of Deeds document checklist" />
            </label>
          </div>
          <label>Work Product / Findings
            <textarea name="body" required rows="7" maxlength="20000" placeholder="Record the work performed, findings, source references, outstanding requirements and recommended next operational step. Do not make legal decisions or promise client outcomes."></textarea>
          </label>
          <div class="btn-row">
            <button type="submit" class="btn secondary" data-action="save-product" ${currentMatters.length ? "" : "disabled"}>Save Internal Draft</button>
            <button type="button" class="btn primary" data-action="save-submit-product" ${currentMatters.length ? "" : "disabled"}>Save &amp; Submit for Lawyer Review</button>
            <button type="button" class="btn secondary" data-action="cancel-edit">Clear</button>
          </div>
        </form>
        <p class="muted">Lawyer approval here means internal work acceptance only. Client communication, document signing and release remain separate Lawyer-controlled actions.</p>
      </div>
      <div class="card ops-section-gap">
        <h3>${isLawyer ? "Matter Work Products &amp; Review Queue" : "My Work Products &amp; Review Status"}</h3>
        <div data-role="wp-list"><p class="muted">Loading work products…</p></div>
      </div>
    </section>
  `;

  bindSearchablePickers(container);
  const statusEl = container.querySelector('[data-role="wp-status"]');
  const listEl = container.querySelector('[data-role="wp-list"]');
  const formEl = container.querySelector('[data-form="work-product"]');
  const setStatus = (message, isError = false) => {
    if (!message) {
      statusEl.textContent = "";
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
      return;
    }
    if (isError) {
      statusEl.innerHTML = renderErrorAlert(message, { retryAction: "refresh-products" });
      statusEl.className = "ops-status";
      statusEl.removeAttribute("role");
      statusEl.removeAttribute("aria-live");
    } else {
      statusEl.textContent = message;
      statusEl.className = "ops-status";
      statusEl.setAttribute("role", "status");
      statusEl.setAttribute("aria-live", "polite");
    }
    if (onNotify) onNotify(message, isError);
  };

  function clearForm() {
    formEl.reset();
    formEl.querySelector('input[name="id"]').value = "";
  }

  function renderReviewCallout(item) {
    if (!item.review_note) return "";
    if (item.status === "approved_internal") {
      return `<div class="success-callout" role="status"><strong>Lawyer internal approval note</strong><p>${esc(item.review_note)}</p></div>`;
    }
    if (item.status === "revision_requested") {
      return `<div class="warn-callout" role="status"><strong>Lawyer revision instructions</strong><p>${esc(item.review_note)}</p></div>`;
    }
    return `<div class="info-callout"><strong>Lawyer review note</strong><p>${esc(item.review_note)}</p></div>`;
  }

  function renderList() {
    listEl.innerHTML = currentItems.length
      ? currentItems.map((item) => {
          const canEdit = item.is_author === true &&
            ["draft", "revision_requested"].includes(item.status);
          const canSubmit = canEdit;
          const canReview = isLawyer && item.status === "submitted_for_review";
          const badgeClass =
            item.status === "approved_internal"
              ? "badge badge-live"
              : item.status === "revision_requested"
                ? "badge badge-warn"
                : "badge";
          return `
            <article class="ops-item" data-work-product-id="${esc(item.id)}">
              <div class="intake-row-top">
                <strong>${esc(item.title)}</strong>
                <span class="${badgeClass}">${esc(statusLabel[item.status] || item.status)}</span>
              </div>
              <p class="muted">${esc(item.file_ref || "")} · ${esc(item.case_title || "Matter")} · ${esc(item.product_type || "other")}</p>
              <p class="muted">Prepared by ${esc(item.drafted_by_name || "Staff")}${item.reviewed_by_name ? " · Reviewed by " + esc(item.reviewed_by_name) : ""}${item.updated_at ? ` · Updated <span class="tabular">${esc(formatManilaDateTime(item.updated_at))}</span>` : ""}</p>
              <p class="office-entry-body">${esc(item.body)}</p>
              ${renderReviewCallout(item)}
              <div class="btn-row">
                ${canEdit ? `<button type="button" class="btn secondary" data-edit-product="${esc(item.id)}">Edit Draft</button>` : ""}
                ${canSubmit ? `<button type="button" class="btn primary" data-submit-product="${esc(item.id)}">Submit for Lawyer Review</button>` : ""}
                ${canReview ? `<label>Review note <textarea data-review-note rows="2" maxlength="2000" placeholder="Required when requesting revision; optional for internal approval."></textarea></label><div class="btn-row"><button type="button" class="btn primary" data-review-product="${esc(item.id)}" data-review-action="approve_internal">Approve Internally</button><button type="button" class="btn secondary" data-review-product="${esc(item.id)}" data-review-action="request_revision">Request Revision</button></div>` : ""}
              </div>
              ${Array.isArray(item.events) && item.events.length ? `<details class="order-history"><summary>Work history (${item.events.length})</summary><ol>${item.events.map(e => `<li><span class="muted">${esc(eventLabel[e.event_type] || e.event_type)} · <span class="tabular">${esc(formatManilaDateTime(e.created_at))}</span></span>${e.note ? " — " + esc(e.note) : ""}</li>`).join("")}</ol></details>` : ""}
            </article>`;
        }).join("")
      : `<p class="muted">No work products yet. Start with a field report, research memo, agency submission or working document.</p>`;
  }

  async function loadAll(forceMatters = false) {
    setStatus("");
    listEl.innerHTML = `<p class="muted">Loading work products…</p>`;
    try {
      const [productsRes, loadedMatters] = await Promise.all([
        apiCall({ op: "ops.work_product.list", scope }),
        typeof getMatters === "function"
          ? (forceMatters ? getMatters(true) : getMatters())
          : Promise.resolve(currentMatters),
      ]);
      currentItems = Array.isArray(productsRes?.result) ? productsRes.result : [];
      if (Array.isArray(loadedMatters)) {
        currentMatters = loadedMatters;
        updateSearchablePicker(container, "work-product-matter", currentMatters, {
          placeholder: "Choose an assigned matter",
          emptyMessage: "No assigned matters. Ask a supervising Lawyer to assign a matter.",
          formatLabel: formatMatterOption,
        });
        for (const action of ["save-product", "save-submit-product"]) {
          const button = formEl.querySelector(`[data-action="${action}"]`);
          if (button) button.disabled = currentMatters.length === 0;
        }
      }
      renderList();
    } catch (err) {
      listEl.innerHTML = renderErrorAlert(err?.message || "Could not load internal work products.", { retryAction: "refresh-products" });
      setStatus(err?.message || "Could not load internal work products.", true);
    }
  }

  async function saveProduct(submitAfterSave = false) {
    const fd = new FormData(formEl);
    const caseId = String(fd.get("case_id") || "").trim();
    if (!caseId) {
      setStatus("Choose a matter assigned to your account before saving work.", true);
      return;
    }
    const payload = {
      op: "ops.work_product.save",
      scope,
      id: String(fd.get("id") || "").trim() || null,
      caseId,
      productType: String(fd.get("product_type") || "other"),
      title: String(fd.get("title") || "").trim(),
      body: String(fd.get("body") || "").trim(),
    };
    try {
      const saved = await apiCall(payload);
      const id = saved?.result?.id;
      if (!id) throw new Error("The work product was not confirmed by the server.");
      if (submitAfterSave) {
        await apiCall({ op: "ops.work_product.submit", scope, productId: id });
        clearForm();
        await loadAll();
        setStatus("Work product submitted to the supervising Lawyer for review.");
      } else {
        formEl.querySelector('input[name="id"]').value = id;
        await loadAll();
        setStatus("Internal work draft saved. It has not been sent to a client.");
      }
    } catch (err) {
      setStatus(err?.message || "Could not save the internal work product.", true);
    }
  }

  formEl.addEventListener("submit", (ev) => {
    ev.preventDefault();
    void saveProduct(false);
  });

  container.addEventListener("click", async (ev) => {
    const button = ev.target.closest("button");
    if (!button) return;
    try {
      if (button.dataset.action === "refresh-products" || button.dataset.retryAction === "refresh-products") {
        await loadAll(true);
      } else if (button.dataset.action === "save-submit-product") {
        await saveProduct(true);
      } else if (button.dataset.action === "cancel-edit") {
        clearForm();
        setStatus("Draft editor cleared.");
      } else if (button.dataset.editProduct) {
        const item = currentItems.find((entry) => entry.id === button.dataset.editProduct);
        if (!item) return;
        formEl.querySelector('input[name="id"]').value = item.id;
        formEl.querySelector('[name="case_id"]').value = item.case_id;
        formEl.querySelector('[name="product_type"]').value = item.product_type;
        formEl.querySelector('[name="title"]').value = item.title;
        formEl.querySelector('[name="body"]').value = item.body;
        setStatus("Editing your internal draft. Matter assignment cannot be changed.");
        formEl.scrollIntoView?.({ behavior: "smooth", block: "start" });
      } else if (button.dataset.submitProduct) {
        await apiCall({ op: "ops.work_product.submit", scope, productId: button.dataset.submitProduct });
        await loadAll();
        setStatus("Work product submitted to the supervising Lawyer.");
      } else if (button.dataset.reviewProduct) {
        const action = button.dataset.reviewAction;
        const card = button.closest("[data-work-product-id]");
        const note = String(card?.querySelector("[data-review-note]")?.value || "").trim();
        if (action === "request_revision" && note.trim().length < 3) {
          setStatus("Revision instructions are required before returning work.", true);
          return;
        }
        await apiCall({
          op: "ops.work_product.review",
          scope,
          productId: button.dataset.reviewProduct,
          action,
          note,
        });
        await loadAll();
        setStatus(action === "approve_internal"
          ? "Work product approved internally. No client release was created."
          : "Work product returned to the paralegal with revision instructions.");
      }
    } catch (err) {
      setStatus(err?.message || "That work-product action could not be completed.", true);
    }
  });

  loadAll();
}
