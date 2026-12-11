import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { matterWorkflow } from "../app/portal-workflows.mjs";
import { workflowForm, workflowSubmission } from "../preview/portal-workflows.js";

const foundation = [
  "portal_schema", "portal_enrollment_gate", "persistent_office_and_release_gate",
  "intake_recipient_enrollment", "matter_document_register", "authorized_case_search",
  "scoped_matter_detail", "password_only_account_gate", "explicit_live_client_access",
  "chunked_private_documents", "client_onboarding", "matter_recovery_export",
  "public_inquiries", "required_authenticator", "matter_access"
];
const migration = name => readFile("supabase/calibugan_" + name + ".sql", "utf8");

test("a template remains pinned until a separately authorized lawyer decision", async () => {
  const db = new PGlite();
  const [owner, lawyer, assistant, outsider, client] = Array.from({length:5}, () => id());
  const [matter, secondMatter, otherMatter] = Array.from({length:3}, () => id());
  const empty = {};
  const call = (actor, target, action = "read", payload = empty, aal = "aal2") =>
    db.transaction(async tx => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:actor, role:"authenticated", aal})]);
      await tx.exec("SET LOCAL ROLE authenticated");
      return (await tx.query("SELECT public.calibugan_portal_workflow('live',$1,$2,$3) answer",
        [target,action,JSON.stringify(payload)])).rows[0].answer;
    });
  const code = expected => error => error.code === expected;
  try {
    await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz,
        deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;`);
    for (const name of foundation) await db.exec(await migration(name));
    for (const [user,role] of [[owner,"attorney"],[lawyer,"attorney"],[assistant,"paralegal"],[outsider,"attorney"],[client,"client"]]) {
      await db.query("INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())", [user,user+"@example.test"]);
      await db.query("INSERT INTO auth.mfa_factors VALUES($1,$2,'totp','verified')", [id(),user]);
      await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES('live',$1,$2,$3)", [user,role,role]);
    }
    for (const [target,author] of [[matter,owner],[secondMatter,owner],[otherMatter,outsider]]) {
      await db.query(`INSERT INTO calibugan_portal.office_cases(id,scope,owner_id,recipient_id,file_ref,title,category,parties,summary,stage)
        VALUES($1,'live',$2,$3,$4,'Synthetic file','General','Synthetic parties','Synthetic summary','engaged')`, [target,author,client,target.slice(0,12)]);
    }
    for (const [user,role] of [[lawyer,"lawyer"],[assistant,"paralegal"]])
      await db.query("INSERT INTO calibugan_portal.matter_grants(scope,owner_id,case_id,member_id,role,granted_by) VALUES('live',$1,$2,$3,$4,$1)", [owner,matter,user,role]);
    const baseline = await db.query("SELECT * FROM calibugan_portal.office_cases ORDER BY id");
    await db.exec(await migration("stage1_workflows"));
    assert.deepEqual((await db.query("SELECT * FROM calibugan_portal.office_cases ORDER BY id")).rows,baseline.rows);
    assert.equal((await call(owner,matter)).current,null);
    const first = {id:id(),title:"Firm procedure",steps:["Check submitted materials"],confirmed:true};
    const pin = {id:id(),version:first.id,previous:null,reason:"Approved for this matter",confirmed:true};
    await call(lawyer,matter,"define",first);
    await call(lawyer,matter,"pin",pin);
    await call(lawyer,matter,"pin",pin);
    const second = {...first,id:id(),previous:first.id,steps:["Check updated materials"]};
    await call(owner,matter,"define",second);
    await call(owner,matter,"define",second);
    assert.deepEqual((await call(assistant,matter)).current.steps,first.steps);
    assert.equal((await call(assistant,matter)).versions.length,0);
    assert.equal((await call(owner,secondMatter)).current,null);
    for (const user of [client,outsider]) await assert.rejects(call(user,matter),code("42501"));
    await assert.rejects(call(lawyer,secondMatter),code("42501"));
    await assert.rejects(call(lawyer,matter,"read",{}, "aal1"),code("42501"));
    await assert.rejects(call(assistant,matter,"pin",pin),code("42501"));
    await assert.rejects(call(lawyer,matter,"pin",{...pin,id:id(),version:second.id}),code("40001"));
    await assert.rejects(call(lawyer,matter,"define",{...first,id:id(),steps:["   "]}),code("22023"));
    const decision = {...pin,id:id(),version:second.id,previous:pin.id,reason:"Counsel verified the revised procedure"};
    await assert.rejects(call(lawyer,matter,"pin",{...decision,confirmed:false}),code("22023"));
    await call(lawyer,matter,"pin",decision);
    assert.deepEqual((await call(assistant,matter)).history,[]);
    const result = await call(lawyer,matter);
    assert.equal(result.current.revision,2);
    assert.deepEqual(result.history.map(x=>x.pin),[decision.id,pin.id]);
    assert.equal(result.history[0].reason,decision.reason);
    await assert.rejects(call(outsider,otherMatter,"pin",{...pin,id:id()}),code("42501"));
    await assert.rejects(db.exec("BEGIN; SET LOCAL ROLE authenticated; UPDATE calibugan_portal.workflow_versions SET title='changed';"),code("42501"));
    await db.exec("ROLLBACK");
  } finally { await db.close(); }
});

test("matter workflow dialog and portal preserve explicit approval, steps and expected pin", async () => {
  const matter = {id:id(),stage:"engaged"}, version = {id:id(),title:"Review <source>",revision:2,latest:true,steps:["Compare records"]};
  const w = {current:{...version,pin:id()},versions:[version],canApprove:true,canDefine:true};
  const fields = {id:id(),caseId:matter.id,title:"Updated",steps:"Check one\nCheck two",confirmed:"on",previous:version.id};
  const {action,payload} = workflowSubmission("workflow.define",fields);
  let actual;
  await matterWorkflow({scope:"live",action,payload},(name,args)=>{ actual={name,...args}; });
  assert.equal(actual.name,"workflow");
  assert.equal(actual.target,matter.id);
  assert.deepEqual(actual.payload.steps,["Check one","Check two"]);
  assert.equal(actual.payload.previous,version.id);
  assert.ok(workflowForm(w,matter,"workflow.define",fields.id).body.includes("Review &lt;source&gt;"));
  await assert.rejects(matterWorkflow({scope:"live",action:"pin",payload:{...payload,confirmed:false}}),/Confirm/);
});
