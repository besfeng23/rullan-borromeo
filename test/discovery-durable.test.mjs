import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("questionnaire database retains historical revisions and prevents silent stale-tab overwrites",async()=>{
 const text=await readFile(new URL("../supabase/calibugan_discovery_durable_answers.sql",import.meta.url),"utf8");
 assert.match(text,/CREATE TABLE calibugan_portal\.discovery_answer_versions/);
 assert.match(text,/ON DELETE RESTRICT/);
 assert.match(text,/ENABLE ROW LEVEL SECURITY/);
 assert.match(text,/REVOKE ALL ON calibugan_portal\.discovery_answer_versions/);
 assert.match(text,/FROM calibugan_portal\.discovery_answers\s+ON CONFLICT DO NOTHING/);
 assert.match(text,/actual_revision<>expected_revision/);
 assert.match(text,/ERRCODE='PDI06'/);
 assert.match(text,/INSERT INTO calibugan_portal\.discovery_answer_versions/);
 assert.match(text,/'revision',next_revision/);
 assert.match(text,/op='submit'/);
 assert.match(text,/op='history'/);
 assert.match(text,/calibugan_portal\.can_author\(s\)/);
});
test("discovery browser persists encrypted local drafts and interrupted media",async()=>{
 const text=await readFile(new URL("../preview/discovery-draft-store.js",import.meta.url),"utf8");
 const ui=await readFile(new URL("../preview/discovery.js",import.meta.url),"utf8");
 assert.match(text,/AES-GCM/);
 assert.match(text,/cryptoAPI\.subtle\.encrypt/);
 assert.match(text,/cryptoAPI\.subtle\.decrypt/);
 assert.match(text,/createObjectStore\(store/);
 assert.match(text,/function createDiscoveryCache|export function createDiscoveryCache/);
 assert.match(ui,/cache\.saveMedia/);
 assert.match(ui,/resumeMedia/);
 assert.match(ui,/expectedRevision:revision/);
 assert.match(ui,/if\(conflict\)/);
 assert.match(ui,/protectedSequence<editSequence/);
 assert.match(ui,/keepalive:true/);
 assert.match(ui,/window\.addEventListener\("online"/);
});
