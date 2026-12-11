const escape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[ch]);
const label = version => escape(version.title) + " · v" + escape(version.revision);
const option = version => '<option value="' + escape(version.id) + '">' + label(version) + '</option>';
const hidden = (key, value) => '<input type="hidden" name="' + key + '" value="' + escape(value) + '">';

export function workflowSection(data, matter, button) {
  const workflow = data.workflow;
  if (!workflow || !Array.isArray(workflow.versions) || !Array.isArray(workflow.history)) return data.workflowUnavailable || workflow ? '<section class="matter-summary"><h2>Matter workflow</h2><p role="status">Workflow records could not be loaded. Refresh to retry.</p></section>' : '';
  const { current, history, versions } = workflow;
  const available = matter.stage === "engaged";
  const actions = [];
  if (available && workflow.canApprove && versions.some(v => v.id !== current?.id))
    actions.push(button(current ? "Change workflow version" : "Assign workflow", "workflow.pin", matter.id));
  if (available && workflow.canDefine)
    actions.push(button("Define template version", "workflow.define", matter.id));
  const body = current
    ? '<p><strong>' + label(current) + '</strong></p><ol>' + current.steps.map(step => '<li>' + escape(step) + '</li>').join('') + '</ol>'
    : '<p>No workflow version has been assigned to this matter.</p>';
  const decisions = history.length ? '<details><summary>Workflow decisions (' + history.length + ')</summary><ul>' +
    history.map(event => '<li><strong>' + label(event) + '</strong><br>' + escape(event.reason) + '<br><small>' +
      escape(event.actor) + ' · ' + escape(new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' }).format(new Date(event.date))) +
      '</small></li>').join('') + '</ul></details>' : '';
  return '<section class="matter-summary"><h2>Matter workflow</h2>' + body + decisions +
    (actions.length ? '<div class="office-button-row">' + actions.join('') + '</div>' : '') + '</section>';
}

export function workflowForm(workflow, matter, action, requestId) {
  if (!matter || matter.stage !== "engaged" || !workflow?.canApprove) throw Error("An assigned lawyer must approve workflow decisions.");
  const common = hidden("id", requestId) + hidden("caseId", matter.id);
  if (action === "workflow.define" && workflow.canDefine) {
    return { title: "Define template version", action, submit: "Approve version", body: common +
      '<label>Template series<select name="previous"><option value="">New template</option>' + workflow.versions.filter(v => v.latest).map(option).join('') + '</select></label>' +
      '<label>Template name<input name="title" maxlength="100" required></label>' +
      '<label>Firm procedure steps, one per line<textarea name="steps" rows="6" maxlength="4859" required></textarea></label>' +
      '<p class="office-form-note">Use reusable steps without client details. Jurisdiction-specific requirements await firm evidence. Existing matters keep their assigned versions.</p>' +
      '<label class="approval"><input type="checkbox" name="confirmed" required><span>I approve this reusable template version.</span></label>' };
  }
  if (action !== "workflow.pin") throw Error("This workflow action is unavailable.");
  const current = workflow.current, choices = workflow.versions.filter(v => v.id !== current?.id);
  if (!choices.length) throw Error("An approved template version is required.");
  return { title: current ? "Change workflow version" : "Assign workflow", action, submit: "Approve assignment", body: common +
    hidden("previous", current?.pin || "") + '<p class="office-form-note">Current version: ' + (current ? label(current) : 'Unassigned') + '</p>' +
    '<label>Approved version<select name="version" required><option value="">Choose a version</option>' + choices.map(option).join('') + '</select></label>' +
    '<details><summary>Review available versions</summary>' + choices.map(v => '<p><strong>' + label(v) + '</strong></p><ol>' +
      v.steps.map(step => '<li>' + escape(step) + '</li>').join('') + '</ol>').join('') + '</details>' +
    '<label>Reason for this decision<textarea name="reason" maxlength="1000" required></textarea></label>' +
    '<label class="approval"><input type="checkbox" name="confirmed" required><span>I approve this version for this matter.</span></label>' };
}

export function workflowSubmission(action, fields) {
  const payload = { ...fields, previous: fields.previous || null, confirmed: fields.confirmed === "on" };
  if (action === "workflow.define") payload.steps = fields.steps.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  return { action: action.slice("workflow.".length), payload };
}
