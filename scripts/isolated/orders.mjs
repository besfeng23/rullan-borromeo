// Fictional accounts, real local Supabase services, real ClamD, no Gemini call.
import { verifyLogout } from "./revocation.mjs";
import { isolatedRuntime, origin } from "./runtime.mjs";
import { totp } from "./totp.mjs";
import { createHash, randomBytes, randomUUID as uid } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { signup } from "./signup.mjs";
import { setup } from "./scanner.mjs";
import { createPortalService } from "../../app/portal-service.mjs";
import { sampleOrder } from "../review-fixture.mjs";
import {
  createRecoveryCopy,
  openRecoveryCopy,
} from "../../preview/portal-backup.js";
import { restoreRecoveryInMemory } from "../verify-portal-backup.mjs";
import { unseal } from "../../app/common.mjs";
const hash = (b) => createHash("sha256").update(b).digest("hex");
const { db, anonKey, close } = await isolatedRuntime();
const scope = "review";
const cfg = {
  origin,
  authUrl: origin,
  authKey: anonKey,
  matterReview: true,
  encryption: randomBytes(32),
};
let phase = "initialization";
let api;
const reqFor = (cookie) =>
  new Request(cfg.origin, { method: "POST", headers: { cookie } });
function agent(a) {
  let cookie = "";
  const call = async (op, fields = {}) => {
    const r = await api(reqFor(cookie), { scope, op, ...fields });
    if (r.cookie) cookie = [r.cookie].flat()[0].split(";")[0];
    return r.result ?? r;
  };
  const login = async () => {
    phase = "sign in " + a.name;
    const r = await call("auth.password", {
      email: a.email,
      password: a.password,
    });
    assert.equal(r.state, "mfa_required");
    await assert.rejects(
      call("office.review", { action: "queue", payload: {} }),
      { status: 403 },
    );
    phase = "MFA " + a.name;
    if (!a.secret) {
      const otp = await call("auth.mfa.enroll");
      a.secret = otp.secret;
      a.factorId = otp.factorId;
    } else {
      assert.equal(r.mfa.stage, "challenge");
      while (a.last === totp(a.secret)) await wait(500);
    }
    a.last = totp(a.secret);
    assert.equal(
      (await call("auth.mfa.verify", { factorId: a.factorId, code: a.last }))
        .state,
      "signed_in",
    );
    assert.equal((await call("state")).state, "ready");
  };
  return {
    login,
    call,
    getCookie: () => cookie,
    review: (action, payload) => call("office.review", { action, payload }),
    team: (action, payload) => call("office.team", { action, payload }),
    act: (action, payload) => call("office.action", { action, payload }),
  };
}
try {
  console.log("PASS schema, lock / activation and anonymous PostgREST denial");
  const actors = {};
  for (const name of ["owner", "associate", "client", "gateway", "scanner"]) {
    phase = "signup " + name;
    const email = name + "@example.test",
      password = randomBytes(22).toString("base64url") + "a1A!";
    const id = await signup(email, password);
    actors[name] = { email, id, password, name };
    if (["gateway", "scanner"].includes(name))
      await db.query(
        "insert into calibugan_portal.document_principals(user_id,kind) values($1,$2)",
        [id, name],
      );
    else
      await db.query(
        "insert into calibugan_portal.memberships(scope,user_id,role,display_name) values($1,$2,$3,$4)",
        [
          scope,
          id,
          name === "client" ? "client" : "review_operator",
          "Test " + name,
        ],
      );
  }
  console.log(
    "PASS five fictional GoTrue signups with isolated SMTP confirmation",
  );
  phase = "quarantine";
  await db.query(
    "UPDATE calibugan_portal.document_storage_policy SET staging_enabled=true,uploads_enabled=true,activation_evidence_sha256=$1,gate_activated_at=clock_timestamp()",
    [hash("isolated stack, no production data")],
  );
  const { documentStore, scan } = setup({
    ...actors,
    anonKey,
    clamPort: 54714,
  });
  api = createPortalService(cfg, {
    documentStore,
    assistanceEnv: {},
    sendModel: async () => {
      throw Error("External calls disabled");
    },
  }).api;
  const owner = agent(actors.owner),
    delegate = agent(actors.associate),
    client = agent(actors.client);
  for (const person of [owner, delegate, client]) await person.login();
  console.log("PASS three independent MFA sign-ins with AAL1 records rejected");
  const caseId = uid(),
    workId = uid(),
    draftId = uid(),
    title = "Petition for correction",
    recipient = actors.client.id;
  const detail = () => owner.review("detail", { caseId });
  const cmd = (o) => ({ caseId, requestId: uid(), confirmed: true, ...o });
  phase = "case and engagement";
  await owner.act("case.create", {
    id: caseId,
    recipient,
    reference: "RTC-2025-102",
    title,
    category: "Civil",
    parties: "Fictional respondents",
    summary: "The court set the hearing on March 10, 2027.",
  });
  for (const [expected, stage] of [
    ["pending_conflict", "conflict_cleared"],
    ["conflict_cleared", "engaged"],
  ])
    await owner.act("case.transition", {
      caseId,
      expected,
      stage,
      reason: "Rehearsal of engagement.",
    });
  await owner.act("work.create", {
    caseId,
    id: workId,
    kind: "hearing",
    label: "Initial hearing",
    source: "First order",
    due: "2027-03-10",
  });
  await owner.act("work.transition", {
    caseId,
    id: workId,
    expected: "proposed",
    state: "confirmed",
    reason: "Earlier order read.",
  });
  await owner.act("entry.add", {
    caseId,
    id: draftId,
    kind: "draft",
    title: "Witness call",
    body: "Notify witness to attend the hearing on March 10, 2027.",
  });
  phase = "delegation";
  const grant = await owner.team(
    "grant",
    cmd({ email: actors.associate.email, role: "associate" }),
  );
  await assert.rejects(delegate.review("detail", { caseId }), { status: 403 });
  await assert.rejects(client.review("detail", { caseId }), { status: 403 });
  await assert.rejects(client.call("office.export", { id: caseId }), {
    status: 403,
  });
  await assert.rejects(owner.call("office", { scope: "live" }), {
    status: 403,
  });
  console.log(
    "PASS restricted access across user, role, workspace and recovery",
  );
  async function upload(passage, n) {
    const fileId = uid(),
      bytes = sampleOrder(passage),
      fileHash = hash(bytes);
    phase = "upload " + n;
    await owner.call("office.resource", {
      action: "file.add",
      payload: {
        id: fileId,
        caseId,
        name: "Revised order " + n + ".pdf",
        mime: "application/pdf",
        base64: bytes.toString("base64"),
      },
    });
    phase = "quarantine denial " + n;
    await assert.rejects(
      owner.call("office.file.part", { id: fileId, index: 0 }),
      (e) => [403, 404, 409].includes(e.status),
    );
    phase = "scan " + n;
    const outcome = await scan();
    assert.equal(outcome?.outcome, "clean");
    phase = "readback " + n;
    const saved = await owner.call("office.file.part", {
      id: fileId,
      index: 0,
    });
    assert.equal(hash(Buffer.from(saved.base64, "base64")), fileHash);
    await assert.rejects(
      delegate.call("office.file.part", { id: fileId, index: 0 }),
      (e) => [403, 404].includes(e.status),
    );
    console.log(
      "PASS private upload, quarantine, scan and byte-identical readback " + n,
    );
    return { fileId, fileHash, passage };
  }
  const first = await upload(
    "The hearing set for March 10, 2027 is hereby reset to March 24, 2027.",
    1,
  );
  phase = "proposal";
  const d = await detail();
  assert.ok(d.cleanFiles.includes(first.fileId));
  const p = cmd({
    ...first,
    frame: d.frame,
    workId,
    newDate: "2027-03-24",
    locator: "Page 1",
    summary: "Hearing rescheduled.",
    uncertainty: "Verify service separately.",
  });
  phase = "assistance scope";
  const comparison = {
    ...first,
    caseId,
    purpose: "analysis",
    frame: d.frame,
    locator: "Page 1",
    preview: true,
  };
  const preview = await owner.review("assist", comparison);
  assert.equal(preview.eligible, false);
  assert.equal(preview.previewReceipt, null);
  await assert.rejects(
    owner.review("assist", {
      ...comparison,
      preview: false,
      confirmed: true,
      digest: preview.digest,
      requestId: uid(),
    }),
    { status: 403 },
  );
  await assert.rejects(delegate.review("assist", comparison), { status: 403 });
  console.log(
    "PASS current-scan comparison preview and denied model disclosure",
  );
  phase = "proposal";
  await owner.review("propose", p);
  assert.ok((await detail()).findings.some((row) => row.target === draftId));
  phase = "decision";
  const decision = cmd({
    changeId: p.requestId,
    version: 1,
    decision: "approve",
    reason: "Checked the signed copy, service remains separate.",
    summary: "Hearing now March 24. Service still to be verified.",
    newDate: p.newDate,
    assignee: actors.associate.id,
    grantId: grant.grantId,
    task: "Check witness attendance.",
  });
  const accepted = await owner.review("decide", decision);
  assert.deepEqual(await owner.review("decide", decision), accepted);
  await assert.rejects(
    owner.review("decide", { ...decision, requestId: uid() }),
    { status: 409 },
  );
  phase = "completion";
  const task = (version) => cmd({ taskId: accepted.taskId, version });
  assert.equal(
    (await delegate.team("acknowledge", task(1))).state,
    "acknowledged",
  );
  assert.equal(
    (
      await delegate.team("report", {
        ...task(2),
        report: "Witness availability confirmed.",
      })
    ).state,
    "reported",
  );
  assert.equal((await owner.team("close", task(3))).state, "closed");
  console.log(
    "PASS confirmed correction, duplicate replay, stale denial, delegate report and closure",
  );
  phase = "publication";
  const body = "The hearing has moved to March 24, 2027.";
  const release = cmd({
    changeId: p.requestId,
    recipient,
    recipientName: "Test client",
    matterTitle: title,
    expectedDate: p.newDate,
    body,
  });
  assert.deepEqual(await client.call("client"), []);
  await assert.rejects(client.review("publish", release), { status: 403 });
  await owner.review("publish", release);
  const visible = await client.call("client");
  assert.equal(visible.length, 1);
  assert.equal(visible[0].body, body);
  assert.equal(visible[0].date, p.newDate);
  assert.ok(!JSON.stringify(visible).includes(first.passage));
  console.log(
    "PASS separate recipient-bound client release and internal isolation",
  );
  phase = "second original";
  const next = await upload(
    "The March 24, 2027 hearing is reset to April 7, 2027.",
    2,
  );
  phase = "supersession";
  const p2 = cmd({
    ...next,
    frame: (await detail()).frame,
    workId,
    locator: "Page 1",
    summary: "Amended hearing order.",
    newDate: "2027-04-07",
    supersedes: p.requestId,
  });
  await owner.review("propose", p2);
  await owner.review("decide", {
    ...decision,
    requestId: uid(),
    changeId: p2.requestId,
    summary: "New date is April 7.",
    newDate: p2.newDate,
  });
  assert.deepEqual(await client.call("client"), []);
  console.log("PASS subsequent order and stale client release removal");
  phase = "recovery";
  const passphrase = randomBytes(24).toString("hex");
  const copy = await createRecoveryCopy({
    id: caseId,
    scope,
    passphrase,
    request: (op, b) => owner.call(op, b).then((result) => ({ result })),
  });
  const opened = await openRecoveryCopy({ blob: copy.blob, passphrase });
  const restored = await restoreRecoveryInMemory(opened);
  assert.equal(opened.files.size, 2);
  assert.equal(hash(opened.files.get(first.fileId)), first.fileHash);
  assert.equal(hash(opened.files.get(next.fileId)), next.fileHash);
  assert.equal(restored.originalHashes, "all matched");
  assert.equal(restored.restoredPermissions, 0);
  assert.equal(restored.activeReleases, 0);
  console.log(
    "PASS encrypted recovery, no permissions or client releases restored",
  );
  phase = "persisted session";
  const again = agent(actors.owner);
  await again.login();
  const changes = (await again.review("detail", { caseId })).changes;
  assert.equal(changes.length, 2);
  console.log("PASS fresh MFA session and both changes present");
  phase = "revocation";
  await owner.team("revoke", cmd({ grantId: grant.grantId }));
  assert.deepEqual((await delegate.team("list", {})).tasks, []);
  const old = owner.getCookie();
  const access = unseal(cfg.encryption, old.split("=")[1], cfg.origin).access;
  // Hold the original bearer constant across both reads. The app cookie
  // changes at sign-out and must never be used to refresh this request.
  const read = () =>
    fetch(cfg.authUrl + "/rest/v1/rpc/calibugan_portal_review", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        apikey: anonKey,
        Authorization: "Bearer " + access,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ s: scope, op: "detail", b: { caseId } }),
    });
  await verifyLogout({
    read,
    logout: () => owner.call("auth.logout"),
    ownerId: actors.owner.id,
  });
  const stale = await api(reqFor(old), { op: "state" });
  assert.equal(stale.state, "signed_out");
  assert.equal((await again.review("detail", { caseId })).changes.length, 2);
  console.log("PASS active session required after logout");
  phase = "suspension";
  const lock = await import("node:fs/promises").then((fs) =>
    fs.readFile(
      new URL(
        "../../supabase/operations/calibugan_matter_lock.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.query(lock);
  await db.query(
    "UPDATE calibugan_portal.document_storage_policy SET uploads_enabled=false",
  );
  await assert.rejects(again.review("detail", { caseId }), { status: 403 });
  const gated = await again.call("office.export", { id: caseId });
  assert.equal(gated.reviewHistory.matter_changes.length, 2);
  assert.equal(
    (await again.call("office.file.part", { id: next.fileId, index: 0 }))
      .sha256,
    next.fileHash,
  );
  console.log(
    "PASS locked commands with history, protected reads and recovery intact",
  );
} catch {
  console.error("Isolated order exercise failed during " + phase);
  process.exitCode = 1;
} finally {
  await close();
}
