import {documentAvailability} from "./portal-transfer.js";
import {googleReference,workspaceKind} from "./ui/google-links.js";
const e=v=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
export const size=n=>n>=1048576?(n/1048576).toFixed(1)+" MiB":Math.max(0,Math.ceil(n/1024))+" KiB";
export const action=(name,op,id="")=>'<button type="button" class="secondary" data-op="'+e(op)+'" data-id="'+e(id)+'">'+e(name)+'</button>';
export function fileRows(data,files){
 return files.length?files.map(f=>{
   const status=documentAvailability(f),description="document-status-"+f.id;
   return '<article class="resource-row"><div class="resource-symbol" aria-hidden="true">'+(f.mime==="application/pdf"?"PDF":"IMG")+'</div><div class="resource-main"><h3>'+e(f.name)+'</h3><p>'+e(size(f.bytes))+' · '+e(data.cases.find(c=>c.id===f.case_id)?.file_ref||"Matter file")+'</p><small>Private original'+(status.state==="legacy"&&status.canDownload?"":" · "+e(status.label))+'</small>'+(status.message?'<p id="'+e(description)+'">'+e(status.message)+'</p>':"")+'</div>'+(status.canDownload?action("Download","office-download",f.id):'<button type="button" class="secondary" disabled aria-disabled="true"'+(status.message?' aria-describedby="'+e(description)+'"':"")+'>Download</button>')+'</article>';
 }).join(""):'<div class="office-collection-empty resource-empty"><h3>No documents here yet.</h3><p>Add a PDF or image to an active matter. The original stays private until a separate copy is released.</p></div>';
}
export function fileReleaseOptions(files){
 return files.filter(f=>f.mime==="application/pdf").map(f=>{
   const status=documentAvailability(f);
   return '<option value="'+e(f.id)+'"'+(status.canShare?"":' disabled')+'>'+e(f.name)+(status.canShare?"":" · "+e(status.label))+'</option>';
 }).join("");
}
export function linkRows(data,links){
 return links.length?links.map(x=>{const g=googleReference(x.url);return '<article class="resource-row"><div class="resource-symbol google-symbol" aria-hidden="true">'+(g?({document:"DOC",spreadsheets:"XLS",presentation:"SLD",folder:"DIR",file:"DRV"}[g.kind]||"DRV"):"LINK")+'</div><div class="resource-main"><h3>'+e(x.title)+'</h3><p>'+e(g?workspaceKind[g.kind]:"Reference unavailable")+' · '+e(data.cases.find(c=>c.id===x.case_id)?.file_ref||"Matter file")+'</p></div><div class="resource-actions">'+(g?'<a class="office-link" href="'+e(g.url)+'" target="_blank" rel="noopener noreferrer" aria-label="'+e('Open '+x.title+' in Google, in a new tab')+'">Open in Google ↗</a>':'')+action("Remove","google-remove",x.id)+'</div></article>';}).join(""):'<div class="office-collection-empty resource-empty"><h3>No Google links yet.</h3><p>Keep an existing file or folder with its matter. Google sharing permissions stay unchanged.</p></div>';
}
export function activityRows(rows){
 const names={"intake.created":"Inquiry recorded","case.conflict_cleared":"Conflict reviewed","case.engaged":"Engagement approved","case.declined":"Inquiry declined","case.closed":"Matter closed","case.recipient_bound":"Recipient linked","work.created":"Docket item recorded","work.confirmed":"Date confirmed","work.proposed":"Date revised; awaiting review","work.done":"Work completed","entry.note":"Internal note saved","entry.draft":"Working draft saved","entry.fee":"Fee recorded","entry.expense":"Expense recorded","file.add":"Private document uploaded","google.add":"Google reference added","google.remove":"Google reference removed"};
 return rows.length?'<ol class="activity-list">'+rows.map(x=>'<li><span class="activity-dot" aria-hidden="true"></span><div><strong>'+e(names[x.event]||x.event)+'</strong>'+(x.reason?'<p>'+e(x.reason)+'</p>':"")+'<small>'+e(new Date(x.created_at).toLocaleString("en-PH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Manila"}))+'</small></div></li>').join("")+'</ol>':'<p class="office-empty">No recorded matter activity yet.</p>';
}
export function workspaceTools(){
 return '<section class="workspace-shortcuts" id="google-connection"><h2>Google Workspace connection</h2><p role="status">Checking the Google connection…</p></section>' +
   '<section class="workspace-shortcuts"><h2>Firm Sheet tracker</h2><p>Awaiting a firm-approved tracker sample and column mapping. No ledger is connected.</p></section>' +
   '<section class="workspace-shortcuts" aria-labelledby="workspace-shortcuts-title"><header><h2 id="workspace-shortcuts-title">Open Google directly</h2><p>Shortcuts to your own Google account.</p></header><div class="workspace-tool-list"><a href="https://drive.google.com/" target="_blank" rel="noopener noreferrer"><span><strong>Drive</strong><small>Files & folders</small></span><span aria-hidden="true">↗</span></a><a href="https://docs.google.com/document/" target="_blank" rel="noopener noreferrer"><span><strong>Docs</strong><small>Working documents</small></span><span aria-hidden="true">↗</span></a><a href="https://mail.google.com/" target="_blank" rel="noopener noreferrer"><span><strong>Gmail</strong><small>Email</small></span><span aria-hidden="true">↗</span></a><a href="https://calendar.google.com/" target="_blank" rel="noopener noreferrer"><span><strong>Calendar</strong><small>Your schedule</small></span><span aria-hidden="true">↗</span></a></div></section>';
}
export function searchForm(conflict=false,id=""){
 return '<div class="matter-search"><label for="'+(conflict?"conflict-term":"matter-term")+'">'+(conflict?"Search previous matters for a party":"Search matter register")+'</label><div class="search-inline"><input id="'+(conflict?"conflict-term":"matter-term")+'" type="search" maxlength="120" placeholder="Name, party or file reference"><button class="secondary" type="button" aria-label="Search records" data-op="'+(conflict?"conflict-search":"matter-search")+'" data-id="'+e(id)+'">Search</button></div><p class="office-form-note">'+(conflict?"Candidate matches assist review; absence of a match is not conflict clearance.":"Includes older matters.")+'</p><div id="'+(conflict?"conflict-results":"matter-results")+'" aria-live="polite"></div></div>';
}
export function searchRows(items,conflict=false){
 if(!Array.isArray(items))throw Error("Search result unavailable.");
 return items.length?'<ul class="search-results">'+items.map(x=>'<li><strong>'+(conflict?e(x.title):'<a href="#matter/'+encodeURIComponent(x.id)+'">'+e(x.title)+'</a>')+'</strong><small>'+e(x.file_ref)+' · '+e(x.parties)+'</small></li>').join("")+'</ul><p class="office-form-note">Up to 50 results shown.</p>':'<p class="office-empty">No matching records found.</p>';
}
