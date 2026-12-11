import { strict as assert } from "node:assert";
import test from "node:test";
import { clientPage, publicPage } from "../preview/ui/pages.js";

test("landing links to real intake while preserving practice claims and reference isolation", () => {
  const page = publicPage({mode:"firm", displayName:"Atty. Rudeza Sheena A. Calibugan",
    credentials:[{label:"Private number",value:"Do not display"}]});
  assert.match(page,/href="\/consultation\.html"/);
  assert.match(page,/An appointment or engagement requires separate confirmation/);
  assert.doesNotMatch(page,/data-act="inquiry"/);
  assert.match(publicPage({}, {reference:true}),/data-act="inquiry"/);
  assert.match(page,/href="#intake-process"/);
  assert.match(page,/href="#intake-preparation"/);
  assert.match(page,/href="\/portal\.html#client"/);
  assert.match(publicPage({}, {reference:true}),/data-act="surface" data-id="client"/);
  assert.match(page,/href="\/portal\.html#office"/);
  assert.match(publicPage({}, {reference:true}),/<a href="\/#client"[^>]*data-id="client"/);
  assert.match(publicPage({}, {reference:true}),/<a href="\/#today"[^>]*data-id="today"/);
  assert.match(page,/counsel-home/);
  assert.match(page,/Rullan-Borromeo <span>Law<\/span>/);
  assert.match(page,/Geraldine Rullan-Borromeo/);
  assert.match(page,/Banawe Square/);
  assert.match(page,/info@borromeo-rullan-law.com/);
  assert.doesNotMatch(page,/Calibugan|Tagbilaran|Bohol/);
  assert.doesNotMatch(page,/landing-emblem|landing-mast/);
  assert.doesNotMatch(page,/Do not display|Practice focus|Firm name pending approval/);
  const verified = publicPage({mode:"firm",displayName:"Approved Practice Name",
    credentialsOptIn:true, credentials:[{label:"Credential",value:"Approved credential"}]}, {reference:true});
  assert.match(verified,/Approved Practice Name/);
  assert.match(verified,/Approved credential/);
});

test("client page prioritizes the nearest shared date and keeps an ordered, escaped history", () => {
  const page = clientPage([
    {kind:"milestone", title:"Later date",date:"2200-02-01",created_at:"2026-04-20"},
    {kind:"document",id:"recipient-document", title:"Document from counsel",body:"<script>must be escaped</script>",created_at:"2026-04-22"},
    {kind:"milestone", title:"Next scheduled event",body:"Bring previously requested paperwork.",date:"2200-01-01",created_at:"2026-04-19"},
    {kind:"milestone", title:"Past date",date:"2020-01-01",created_at:"2026-04-18"},
  ]);
  assert.match(page,/Next confirmed date[\s\S]*Next scheduled event[\s\S]*Bring previously requested paperwork[\s\S]*Other updates/);
  assert.equal(page.match(/Next scheduled event/g)?.length,1);
  assert.ok(page.indexOf("Document from counsel") < page.indexOf("Later date"));
  assert.match(page,/data-act="download" data-id="recipient-document"/);
  assert.match(page,/&lt;script&gt;must be escaped/);
  assert.doesNotMatch(page,/<script>|Pay now/);
  const unshared=clientPage([]);
  assert.match(unshared,/No items have been shared with you/);
  assert.doesNotMatch(unshared,/Next confirmed date|Download document/);
});

test("client connecting and offline states show no actual, stale, or downloadable record", () => {
  const stale = [{kind:"document",id:"private-id",title:"Private stale title",body:"private body"}];
  for (const state of ["connecting","offline"]) {
    const page = clientPage(stale,{state,example:[{title:"Fictional example",body:"<example>"}]});
    assert.match(page,/Your matter updates/);
    assert.match(page,/FICTIONAL EXAMPLE/);
    assert.match(page,/&lt;example&gt;/);
    assert.match(page,/data-act="temporary-workspace"/);
    assert.doesNotMatch(page,/Private stale title|private body|private-id|data-act="download"|No items have been shared with you/);
  }
});
