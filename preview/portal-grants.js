// Render only the matter-specific or delegated projection returned by the server.
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
})[c]);

export function clientIds(record) {
  return Array.isArray(record?.client_ids) ? record.client_ids : record?.recipient_id ? [record.recipient_id] : [];
}

export function grantRows(record, grants) {
  const owner = record.staff_role === "owner";
  return grants.map(grant =>
    '<article class="office-row"><div><h3>'+escape(grant.name)+'</h3><p>'+escape(grant.role)+'</p>'+
    (grant.instruction ? '<p>'+escape(grant.instruction)+'</p>' : '')+
    (grant.report ? '<p>Work report · '+escape(grant.report)+'</p>' : '')+
    '</div>'+(owner ? '<button class="secondary" data-office="access.revoke" data-id="'+escape(grant.id)+'">Revoke access</button>' : '')+'</article>'
  ).join("") || '<p>No additional access has been granted.</p>';
}

export function assignmentDesk(rows) {
  return '<header class="office-page-head"><h1>My delegated work</h1></header>'+
    '<section class="office-section">'+(rows.map(row =>
      '<article class="office-row"><div><h2>'+escape(row.file_ref)+'</h2><p>'+escape(row.instruction)+'</p>'+
      '<button class="secondary" type="button" data-assigned-workflow="'+escape(row.case_id)+'" aria-expanded="false">View workflow</button><div data-assigned-steps aria-live="polite"></div>'+
      (row.report ? '<p>Reported · '+escape(row.report)+'</p>' :
        '<form data-assignment-report data-case="'+escape(row.case_id)+'" data-grant="'+escape(row.id)+'"><label>Work report<textarea name="report" required maxlength="1500"></textarea></label><button class="primary" type="submit">Submit report</button></form>')+'</div></article>'
    ).join("") || '<p>You have no current assignments.</p>')+'</section><output id="portal-message" role="status"></output>';
}
