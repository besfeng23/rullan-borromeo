import { strict as assert } from "node:assert";
import test from "node:test";
import { clientPage, publicPage } from "../preview/ui/pages.js";

test("firm landing uses the new public identity without importing previous practice credentials or granting account access",()=>{
  const page=publicPage({mode:"firm",displayName:"Previous Practice Name",credentialsOptIn:true,credentials:[{label:"Private credential",value:"Never publish"}]});
  assert.match(page,/Rullan-Borromeo/);
  assert.match(page,/Geraldine Rullan-Borromeo/);
  assert.match(page,/info@borromeo-rullan-law.com/);
  assert.match(page,/tel:\+639175970381/);
  assert.match(page,/Banawe Square/);
  assert.match(page,/onboarding verification/);
  assert.match(page,/href="\/consultation\.html"/);
  assert.doesNotMatch(page,/Previous Practice Name|Private credential|Never publish|Calibugan|Tagbilaran|\/portal\.html|data-act="inquiry"/i);
  const sample=publicPage({}, {reference:true});
  assert.match(sample,/Sample <span>legal practice/);
  assert.match(sample,/data-act="inquiry"/);
  assert.match(sample,/href="\/#client"[^>]*data-id="client"/);
  assert.match(sample,/href="\/#today"[^>]*data-id="today"/);
  assert.doesNotMatch(sample,/Rullan-Borromeo|Calibugan/);
  const approved=publicPage({mode:"firm",displayName:"Approved Practice Name",credentialsOptIn:true,credentials:[{label:"Credential",value:"Approved credential"}]}, {reference:true});
  assert.match(approved,/Approved Practice Name/);
  assert.match(approved,/Approved credential/);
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
