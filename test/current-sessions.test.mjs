import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uid } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createReviewFixture } from "../scripts/review-fixture.mjs";
import { stagedMatterSql } from "../scripts/stage-matter-sql.mjs";

const denied = { code: "42501" };
const patch = (name) => readFile("supabase/calibugan_" + name + ".sql", "utf8");

async function withSessions(t) {
  const f = await createReviewFixture({legacySessions:true});
  t.after(() => f.pg.close());
  const { pg, owner, sessionIds } = f;
  const sid = sessionIds.get(owner);
  const as = (user, session, aal, sql, args = []) =>
    pg.transaction(async (tx) => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({
          sub: user,
          role: "authenticated",
          aal,
          session_id: session,
        }),
      ]);
      await tx.exec("SET LOCAL ROLE authenticated");
      return (await tx.query(sql, args)).rows[0]?.result;
    });
  const read = (session = sid) =>
    as(
      owner,
      session,
      "aal2",
      "SELECT public.calibugan_portal_review('live','detail',$1) result",
      [{ caseId: f.caseId }],
    );
  return { ...f, as, read, sid };
}

test("logout cuts off an otherwise valid token for private RPCs and row policies while another session survives", async (t) => {
  const { pg, sid, owner, other, sessionIds, as, read, caseId } =
    await withSessions(t);
  const replacement = uid();
  await pg.query(
    "INSERT INTO auth.sessions SELECT $1,user_id,aal,factor_id,NULL FROM auth.sessions WHERE id=$2",
    [replacement, sid],
  );
  await pg.exec(await patch("current_sessions"));
  assert.equal((await read()).ownerId, owner);
  const access = () =>
    as(owner, sid, "aal2", "SELECT public.calibugan_portal_access() result");
  assert.ok((await access()).length);
  await assert.rejects(
    as(
      owner,
      sid,
      "aal2",
      "SELECT calibugan_portal.current_session_for($1,$2,'aal2') result",
      [owner, sid],
    ),
    denied,
  );
  await pg.query("DELETE FROM auth.sessions WHERE id=$1", [sid]);
  for (const id of [sid, null, "garbage", uid(), sessionIds.get(other)])
    await assert.rejects(read(id), denied);
  assert.deepEqual(await access(), []);
  await assert.rejects(
    as(
      owner,
      sid,
      "aal2",
      "SELECT public.calibugan_portal_export_matter('live',$1) result",
      [caseId],
    ),
    denied,
  );
  assert.equal((await read(replacement)).ownerId, owner);
  await pg.query(
    "UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id=$1",
    [replacement],
  );
  await assert.rejects(read(replacement), denied);
});

test("the active session must have used a current verified factor on this account", async (t) => {
  const { pg, sid, owner, read, as } = await withSessions(t);
  await pg.exec(await patch("current_sessions"));
  await pg.query(
    "INSERT INTO auth.mfa_factors VALUES ($1,$2,'totp','verified')",
    [uid(), owner],
  );
  await pg.query(
    "UPDATE auth.mfa_factors SET status='unverified' WHERE id=(SELECT factor_id FROM auth.sessions WHERE id=$1)",
    [sid],
  );
  await assert.rejects(read(), denied);
  await pg.query(
    "UPDATE auth.sessions SET aal='aal1',factor_id=null WHERE id=$1",
    [sid],
  );
  await assert.rejects(read(), denied);
  assert.equal(
    await as(
      owner,
      sid,
      "aal1",
      "SELECT public.calibugan_portal_enrolled() result",
    ),
    true,
  );
  await assert.rejects(
    as(
      owner,
      sid,
      "aal1",
      "SELECT public.calibugan_portal_review('live','queue','{}') result",
    ),
    denied,
  );
});

test("upgrades bind new transfer approvals and scanner claims to distinct sessions, preserving old data and failing closed on old leases", async (t) => {
  const { pg, sid, owner, caseId, fileId, as } = await withSessions(t);
  const machine = uid(),
    serviceSession = uid();
  await pg.query(
    "INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())",
    [machine],
  );
  await pg.query("INSERT INTO auth.sessions VALUES($1,$2,'aal1',NULL,NULL)", [
    serviceSession,
    machine,
  ]);
  await pg.query(
    "INSERT INTO calibugan_portal.document_principals(user_id,kind) VALUES($1,'scanner')",
    [machine],
  );
  await pg.exec(
    "UPDATE calibugan_portal.document_storage_policy SET staging_enabled=true",
  );
  const prepare = () =>
    as(
      owner,
      sid,
      "aal2",
      "SELECT public.calibugan_portal_object_migrate_prepare('live',$1) result",
      [fileId],
    );
  await prepare();
  await pg.exec(await stagedMatterSql({ upgrade: true }));
  const leases = async () =>
    (
      await pg.query(
        "SELECT calibugan_portal.document_actor_lease_active(l) AS active FROM calibugan_portal.document_object_leases l ORDER BY owner_session_id NULLS FIRST",
      )
    ).rows.map((r) => r.active);
  assert.deepEqual(await leases(), [false]);
  await prepare();
  assert.deepEqual(await leases(), [false, true]);
  const claim = () =>
    as(
      machine,
      serviceSession,
      "aal1",
      "SELECT public.calibugan_portal_scan_claim() result",
    );
  assert.equal(await claim(), null);
  await pg.query("DELETE FROM auth.sessions WHERE id IN ($1,$2)", [
    sid,
    serviceSession,
  ]);
  assert.deepEqual(await leases(), [false, false]);
  await assert.rejects(claim(), denied);
  await assert.rejects(prepare(), denied);
  assert.equal(
    (
      await pg.query(
        "SELECT id FROM calibugan_portal.office_files WHERE case_id=$1",
        [caseId],
      )
    ).rows[0].id,
    fileId,
  );
});
