import test from "node:test";
import assert from "node:assert/strict";
import { workspaceDeskFeed } from "../preview/ui/workspace.js";
test("desk feed is explicitly disabled until Google authorization", () => {
  for (const state of ["loading", "signed_out", "not_configured", "unavailable"]) {
    const html = workspaceDeskFeed({ state, inbox: {items:[{subject:"private subject"}]} });
    assert.doesNotMatch(html, /private subject|desk-google-grid/);
  }
});
test("desk feed limits and escapes connected records and rejects untrusted links", () => {
  const html = workspaceDeskFeed({
    state:"connected",
    inbox:{status:"ready",items:[
      {subject:"<script>bad</script>",sender:"Fictional sender",url:"https://bad.example/"},
      {subject:"Second",url:"https://mail.google.com/mail/u/0/#inbox/abc"},
      {subject:"Third must not appear"}
    ]},
    calendar:{status:"permission_missing",items:[]},drive:{status:"ready",items:[]}
  });
  assert.match(html,/Live Google records/);
  assert.match(html,/&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(html,/Second/);
  assert.doesNotMatch(html,/<script>|bad\.example|Third must not appear/);
  assert.match(html,/Access was not granted/);
});
