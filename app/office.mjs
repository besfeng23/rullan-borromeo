import { googleReference } from "../preview/ui/google-links.js";
import {
  fixtureEmail,
  practiceSettingsAction,
  practiceMattersModel,
  practiceMatterAction,
  addRelease,
  releaseProjection,
} from "./practice.mjs";
import { randomUUID } from "node:crypto";
import { audit, many, one } from "./queries.mjs";
import { choice, uuid, value, email, requireThat, digest } from "./common.mjs";
import { invite } from "./owner.mjs";
export async function member(db, ctx) {
  return one(
    db,
    "SELECT actor,email,roles FROM memberships WHERE firm=$1 AND actor=$2 AND active",
    [ctx.firm, ctx.actor],
  );
}
export async function permission(db, ctx, roles, step = false) {
  const m = await member(db, ctx);
  requireThat(
    ctx.plane === "office" &&
      m &&
      roles.some((r) => m.roles.includes(r)) &&
      (!step || ctx.stepup),
    403,
    "This action requires current office permission" +
      (step ? " and two-factor authentication." : "."),
  );
  return m;
}
export async function matterAccess(
  db,
  ctx,
  id,
  allowed = ["lawyer", "associate", "coordinator"],
) {
  await permission(db, ctx, allowed);
  const record = await one(
    db,
    "SELECT m.* FROM matters m JOIN assignments a ON a.firm=m.firm AND a.matter=m.id WHERE m.firm=$1 AND m.id=$2 AND a.actor=$3",
    [ctx.firm, uuid(id), ctx.actor],
  );
  requireThat(record, 404, "Matter unavailable.");
  return record;
}
export async function publishedInquiry(db, ctx, host, b, limiter) {
  requireThat(b.consent === true, 400, "Acknowledge the privacy notice.");
  const id = randomUUID();
  requireThat(
    b.parties === undefined ||
      (Array.isArray(b.parties) && b.parties.length <= 8),
    400,
    "Use up to eight counterparties.",
  );
  const parties = [
    ...new Set(
      [...(b.otherParty ? [b.otherParty] : []), ...(b.parties || [])].map((v) =>
        value(v, 180),
      ),
    ),
  ];
  const details = {
    category: value(b.category ?? "", 100, 0),
    mode: value(b.mode ?? "", 80, 0),
    contactChannel: value(b.contactChannel ?? "", 80, 0),
    parties,
    consent: true,
  };
  const r = await one(
    db,
    "SELECT receive_inquiry($1,$2,$3,$4,$5,$6,$7,$8,$9) AS receipt",
    [
      host,
      uuid(b.request),
      value(b.name, 120),
      fixtureEmail(b.email),
      value(parties[0] || "", 180, 0),
      value(b.summary, 600),
      value(b.notice, 60),
      digest(ctx.firm + ":" + limiter),
      id,
    ],
  );
  await one(db, "SELECT record_inquiry_details($1,$2,$3,$4::jsonb)", [
    ctx.firm,
    r.receipt,
    b.request,
    JSON.stringify(details),
  ]);
  return { receipt: r.receipt };
}
const staff = ["lawyer", "associate", "coordinator"];
export async function officeModel(db, ctx) {
  requireThat(
    ctx.plane === "office",
    403,
    "Firm office authorization is required.",
  );
  const f = ctx.firm,
    actor = ctx.actor;
  const m = await member(db, ctx);
  const shared = await releaseProjection(db, ctx);
  if (!m) {
    requireThat(
      shared.length ||
        (ctx.previewClient === true && ctx.actor === "client" && ctx.verified),
      403,
      "An active membership or client grant is required.",
    );
    return { roles: ["client"], shared };
  }
  const has = (...a) => a.some((r) => m.roles.includes(r));
  const out = { roles: m.roles, email: m.email, shared };
  if (has("admin")) {
    out.team = await many(
      db,
      "SELECT actor,email,roles,active FROM memberships WHERE firm=$1 ORDER BY email",
      [f],
    );
    out.invites = await many(
      db,
      "SELECT email,roles,expires,claimed_at,revoked,left(digest,16) AS reference FROM invitations WHERE firm=$1 ORDER BY expires DESC",
      [f],
    );
    out.activity = await many(
      db,
      "SELECT action,created_at FROM audit WHERE firm=$1 ORDER BY id DESC LIMIT 25",
      [f],
    );
  }
  if (has("lawyer", "coordinator")) {
    out.intakeOwners = await many(
      db,
      "SELECT actor,email FROM memberships WHERE firm=$1 AND active AND roles && ARRAY['lawyer','coordinator'] ORDER BY actor=$2 DESC,email",
      [f, actor],
    );
    out.inquiries = await many(
      db,
      `SELECT i.id,i.name,i.email,i.other_party,i.summary,i.created_at,coalesce((SELECT details FROM inquiry_details it WHERE it.firm=i.firm AND it.inquiry=i.id),'{}'::jsonb) AS particulars,(SELECT d.outcome FROM decisions d WHERE d.firm=i.firm AND d.inquiry=i.id AND stage='conflict' ORDER BY d.created_at DESC LIMIT 1) AS conflict,(SELECT d.outcome FROM decisions d WHERE d.firm=i.firm AND d.inquiry=i.id AND stage='engagement' ORDER BY d.created_at DESC LIMIT 1) AS engagement, converted_inquiry(i.id) AS converted, ff.assignee AS followup_owner, ff.due_on::text AS followup_due, ff.state AS followup_state FROM inquiries i LEFT JOIN intake_followups ff ON ff.firm=i.firm AND ff.inquiry=i.id WHERE i.firm=$1 ORDER BY i.created_at DESC LIMIT 200`,
      [f],
    );
  }
  if (has(...staff)) {
    out.matters = await many(
      db,
      "SELECT m.id,m.title,m.created_at,m.file_ref,m.category,m.inquiry FROM matters m JOIN assignments a ON a.firm=m.firm AND a.matter=m.id WHERE a.actor=$2 AND m.firm=$1 ORDER BY m.created_at DESC",
      [f, actor],
    );
    out.work = await many(
      db,
      `SELECT w.* FROM work_items w JOIN assignments a ON a.firm=w.firm AND a.matter=w.matter WHERE w.firm=$1 AND a.actor=$2 AND (w.kind<>'note' OR $3) ORDER BY w.due NULLS LAST,w.created_at DESC`,
      [f, actor, has("lawyer", "associate")],
    );
    if (has("lawyer", "associate"))
      out.googleLinks = await many(
        db,
        "SELECT id,matter,title,kind,url FROM matter_google_links WHERE firm=$1 AND assigned(matter) ORDER BY created_at DESC,id",
        [f],
      );
    if (has("lawyer", "associate"))
      out.files = await many(
        db,
        "SELECT mf.id,mf.matter,mf.name,mf.mime,mf.checked FROM matter_files mf JOIN assignments a ON a.firm=mf.firm AND a.matter=mf.matter WHERE mf.firm=$1 AND a.actor=$2 AND mf.owner_actor=$2",
        [f, actor],
      );
    if (has("lawyer", "associate"))
      out.workingDocuments = await many(
        db,
        "SELECT d.id,d.matter,d.name,d.body,d.review_note,d.updated_at,d.created_at FROM working_documents d JOIN assignments a ON a.firm=d.firm AND a.matter=d.matter WHERE d.firm=$1 AND a.actor=$2 ORDER BY d.updated_at DESC",
        [f, actor],
      );
    out.google =
      (await one(
        db,
        "SELECT email FROM google_connections WHERE firm=$1 AND actor=$2",
        [f, actor],
      )) || null;
    out.googleEnabled = (
      await one(db, "SELECT modules FROM firms WHERE id=$1", [f])
    ).modules.google;
  }
  if (has("finance"))
    out.finance = await many(
      db,
      "SELECT id,matter,body,created_at FROM releases WHERE firm=$1 AND audience='finance' AND recipient=$2 AND NOT revoked ORDER BY created_at DESC",
      [f, ctx.email],
    );
  if (has("lawyer"))
    out.grants = await many(
      db,
      "SELECT r.id,r.matter,r.audience,r.recipient,r.revoked,r.kind,r.title,r.body,r.source_id,r.release_date::text AS date,r.created_at FROM releases r JOIN assignments a ON a.firm=r.firm AND a.matter=r.matter WHERE r.firm=$1 AND a.actor=$2",
      [f, actor],
    );
  await practiceMattersModel(db, ctx, has, out);
  return out;
}
export async function officeAction(db, ctx, op, b) {
  requireThat(
    ctx.plane === "office",
    403,
    "Firm office authorization is required.",
  );
  const f = ctx.firm;
  if (op === "intake.followup") {
    await permission(db, ctx, ["lawyer", "coordinator"], true);
    const inquiry = uuid(b.inquiry);
    const owner = value(b.owner, 180);
    const state = choice(b.state, ["scheduled", "replied"]);
    const due = value(b.due ?? "", 10, 0);
    requireThat(
      (state === "replied" || due) &&
        (!due ||
          (/^\d{4}-\d{2}-\d{2}$/.test(due) &&
            Number.isFinite(Date.parse(due)) &&
            new Date(due).toISOString().slice(0, 10) === due)),
      400,
      "Enter a valid follow-up date.",
    );
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", [
      f,
      inquiry,
    ]);
    const entry = await one(
      db,
      "SELECT converted_inquiry(i.id) AS converted FROM inquiries i WHERE i.firm=$1 AND i.id=$2",
      [f, inquiry],
    );
    requireThat(entry, 404, "Inquiry unavailable.");
    requireThat(
      !entry.converted,
      409,
      "This inquiry is already a matter. Manage its next steps in the matter.",
    );
    const assignee = await one(
      db,
      "SELECT actor FROM memberships WHERE firm=$1 AND actor=$2 AND active AND roles && ARRAY['lawyer','coordinator']",
      [f, owner],
    );
    requireThat(
      assignee,
      400,
      "Choose an active attorney or coordinator from this office.",
    );
    await db.query(
      `INSERT INTO intake_followups(firm,inquiry,assignee,due_on,state,updated_by) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(firm,inquiry) DO UPDATE SET assignee=excluded.assignee,due_on=excluded.due_on,state=excluded.state,updated_by=excluded.updated_by,updated_at=now()`,
      [f, inquiry, assignee.actor, due || null, state, ctx.actor],
    );
    await audit(db, ctx, op, inquiry);
    return { ok: true };
  }
  if (["practice.save", "practice.settings", "practice.pleading"].includes(op))
    return practiceSettingsAction(db, ctx, op, b, permission);
  if (op === "invite.claim") {
    const i = await one(
      db,
      "SELECT * FROM invitations WHERE digest=$1 AND firm=$2 AND expires>now() AND NOT revoked AND claimed_at IS NULL FOR UPDATE",
      [digest(value(b.token, 100)), f],
    );
    requireThat(
      i && i.email === ctx.email && ctx.verified,
      403,
      "The invitation is unavailable for this identity.",
    );
    const existing = await member(db, ctx);
    requireThat(
      !existing,
      409,
      "This account already has an active membership.",
    );
    await db.query(
      "INSERT INTO memberships(firm,actor,email,roles) VALUES($1,$2,$3,$4) ON CONFLICT(firm,actor) DO UPDATE SET email=excluded.email,roles=excluded.roles,active=true",
      [f, ctx.actor, ctx.email, i.roles],
    );
    await db.query("UPDATE invitations SET claimed_at=now() WHERE digest=$1", [
      i.digest,
    ]);
    await audit(db, ctx, op, ctx.actor);
    return { ok: true };
  }
  if (op.startsWith("team.")) {
    await permission(db, ctx, ["admin"], true);
    if (op === "team.invite") return invite(db, ctx, f, b);
    if (op === "team.cancel") {
      const ref = value(b.reference, 16, 16);
      await db.query(
        "UPDATE invitations SET revoked=true WHERE firm=$1 AND left(digest,16)=$2 AND claimed_at IS NULL",
        [f, ref],
      );
    } else if (op === "team.revoke") {
      requireThat(
        b.actor !== ctx.actor,
        409,
        "A firm administrator cannot revoke their own membership here.",
      );
      await db.query(
        "UPDATE memberships SET active=false WHERE firm=$1 AND actor=$2",
        [f, b.actor],
      );
      await db.query(
        "UPDATE invitations SET revoked=true WHERE firm=$1 AND email=(SELECT email FROM memberships WHERE firm=$1 AND actor=$2) AND claimed_at IS NULL",
        [f, b.actor],
      );
      await db.query("DELETE FROM assignments WHERE firm=$1 AND actor=$2", [
        f,
        b.actor,
      ]);
      await db.query(
        "DELETE FROM google_connections WHERE firm=$1 AND actor=$2",
        [f, b.actor],
      );
      await db.query(
        "UPDATE releases SET revoked=true WHERE firm=$1 AND recipient=(SELECT email FROM memberships WHERE firm=$1 AND actor=$2)",
        [f, b.actor],
      );
    } else requireThat(false, 404, "Unknown team action.");
    await audit(db, ctx, op, b.actor || b.reference);
    return { ok: true };
  }
  if (
    [
      "conflict.search",
      "conflict.record",
      "engagement.record",
      "matter.convert",
    ].includes(op)
  ) {
    await permission(db, ctx, ["lawyer"], true);
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", [
      f,
      uuid(b.inquiry),
    ]);
    const i = await one(db, "SELECT * FROM inquiries WHERE firm=$1 AND id=$2", [
      f,
      uuid(b.inquiry),
    ]);
    requireThat(i, 404, "Inquiry unavailable.");
    if (op === "conflict.search") {
      const term = value(b.term, 160, 2);
      return {
        candidates: await many(
          db,
          `SELECT id,name,other_party FROM inquiries i WHERE firm=$1 AND id<>$2 AND (position(lower($3) IN lower(name))>0 OR position(lower($3) IN lower(other_party))>0 OR EXISTS (SELECT 1 FROM inquiry_details it, jsonb_array_elements_text(it.details->'parties') AS party WHERE it.firm=i.firm AND it.inquiry=i.id AND position(lower($3) IN lower(party))>0)) ORDER BY created_at DESC LIMIT 30`,
          [f, i.id, term],
        ),
      };
    }
    const converted = await one(
      db,
      "SELECT id,lawyer FROM matters WHERE firm=$1 AND inquiry=$2",
      [f, i.id],
    );
    if (
      converted ||
      (await one(db, "SELECT converted_inquiry($1) AS yes", [i.id])).yes
    ) {
      requireThat(
        op === "matter.convert" && converted?.lawyer === ctx.actor,
        409,
        "Inquiry already converted.",
      );
      return { matter: converted.id };
    }
    const conflict = await one(
      db,
      "SELECT id,outcome,created_at FROM decisions WHERE firm=$1 AND inquiry=$2 AND stage='conflict' ORDER BY created_at DESC LIMIT 1",
      [f, i.id],
    );
    if (op !== "conflict.record")
      requireThat(
        conflict?.outcome === "clear",
        409,
        "Record conflict clearance first.",
      );
    if (op === "matter.convert") {
      const e = await one(
        db,
        "SELECT outcome FROM decisions WHERE firm=$1 AND inquiry=$2 AND stage='engagement' AND clearance=$3 ORDER BY created_at DESC LIMIT 1",
        [f, i.id, conflict.id],
      );
      requireThat(
        e?.outcome === "approved",
        409,
        "Record engagement approval after the latest clearance.",
      );
      const id = randomUUID();
      await db.query(
        "INSERT INTO matters(firm,id,inquiry,title,lawyer) VALUES($1,$2,$3,$4,$5)",
        [f, id, i.id, value(b.title, 160), ctx.actor],
      );
      await db.query("INSERT INTO assignments VALUES($1,$2,$3)", [
        f,
        id,
        ctx.actor,
      ]);
      await audit(db, ctx, op, id);
      return { matter: id };
    }
    const stage = op.split(".")[0],
      outcome = choice(
        b.outcome,
        stage === "conflict"
          ? ["clear", "hold", "decline"]
          : ["approved", "declined", "hold"],
      );
    await db.query(
      "INSERT INTO decisions(firm,inquiry,id,stage,outcome,rationale,actor,clearance) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        f,
        i.id,
        randomUUID(),
        stage,
        outcome,
        value(b.rationale, 1200),
        ctx.actor,
        stage === "engagement" ? conflict.id : null,
      ],
    );
    await audit(db, ctx, op, i.id);
    return { ok: true };
  }
  if (["google.link.add", "google.link.remove"].includes(op)) {
    await permission(db, ctx, ["lawyer", "associate"], true);
    const assignedMatter = await matterAccess(db, ctx, b.matter, [
      "lawyer",
      "associate",
    ]);
    if (op === "google.link.add") {
      const ref = googleReference(b.url);
      requireThat(
        ref,
        400,
        "Use a Google Docs, Sheets, Slides, Drive file or Drive folder link.",
      );
      const added = await one(
        db,
        `INSERT INTO matter_google_links
        (firm,matter,id,google_id,kind,title,url,added_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(firm,matter,google_id) DO NOTHING RETURNING id`,
        [
          f,
          assignedMatter.id,
          randomUUID(),
          ref.id,
          ref.kind,
          value(b.title, 120),
          ref.url,
          ctx.actor,
        ],
      );
      requireThat(
        added,
        409,
        "That Google file or folder is already linked to this matter.",
      );
      await audit(db, ctx, op, added.id);
    } else {
      const removed = await one(
        db,
        "DELETE FROM matter_google_links WHERE firm=$1 AND matter=$2 AND id=$3 RETURNING id",
        [f, assignedMatter.id, uuid(b.id)],
      );
      requireThat(removed, 404, "This Google link is no longer available.");
      await audit(db, ctx, op, removed.id);
    }
    return { ok: true };
  }
  const m = await matterAccess(db, ctx, b.matter);
  const lawyer = () => permission(db, ctx, ["lawyer"], true);
  if (
    [
      "ledger.add",
      "finance.add",
      "finance.approve",
      "finance.pay",
      "research.add",
    ].includes(op)
  )
    return practiceMatterAction(db, ctx, m, op, b, permission);
  if (op === "matter.assign" || op === "matter.unassign") {
    await lawyer();
    requireThat(
      m.lawyer === ctx.actor,
      403,
      "Only the responsible lawyer manages assignments.",
    );
    const target = await one(
      db,
      "SELECT actor FROM memberships WHERE firm=$1 AND email=$2 AND active AND roles && $3::text[]",
      [f, email(b.email), staff],
    );
    requireThat(target, 404, "Active staff account unavailable.");
    requireThat(
      target.actor !== m.lawyer,
      409,
      "The responsible lawyer must stay assigned.",
    );
    if (op === "matter.assign")
      await db.query(
        "INSERT INTO assignments VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [f, m.id, target.actor],
      );
    else
      await db.query(
        "DELETE FROM assignments WHERE firm=$1 AND matter=$2 AND actor=$3",
        [f, m.id, target.actor],
      );
  } else if (op === "release.add" || op === "release.revoke") {
    await lawyer();
    if (op === "release.add") return addRelease(db, ctx, m, b);
    const revoked = await one(
      db,
      "UPDATE releases SET revoked=true WHERE firm=$1 AND matter=$2 AND id=$3 RETURNING id",
      [f, m.id, uuid(b.id)],
    );
    requireThat(revoked, 404, "Release unavailable.");
  } else if (op === "document.add" || op === "document.edit") {
    await permission(db, ctx, ["lawyer", "associate"]);
    const name = value(b.name, 180),
      body = value(b.body, 16000),
      review = value(b.review_note || "", 1000, 0);
    if (op === "document.add") {
      const id = randomUUID();
      await db.query(
        "INSERT INTO working_documents(firm,matter,id,name,body,review_note,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [f, m.id, id, name, body, review, ctx.actor],
      );
      await audit(db, ctx, op, id);
      return { id };
    }
    const d = await one(
      db,
      "SELECT id,updated_at FROM working_documents WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",
      [f, m.id, uuid(b.id)],
    );
    requireThat(d, 404, "Working document unavailable.");
    requireThat(
      new Date(d.updated_at).toISOString() === b.expected,
      409,
      "The document has changed; reopen it before editing.",
    );
    await db.query(
      "UPDATE working_documents SET name=$4,body=$5,review_note=$6,updated_at=now() WHERE firm=$1 AND matter=$2 AND id=$3",
      [f, m.id, d.id, name, body, review],
    );
    await audit(db, ctx, op, d.id);
    return { id: d.id };
  } else if (op === "work.check") {
    await permission(db, ctx, ["lawyer", "associate"]);
    const w = await one(
      db,
      "SELECT id,checklist,status FROM work_items WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",
      [f, m.id, uuid(b.id)],
    );
    requireThat(
      w &&
        w.status !== "done" &&
        Number.isInteger(b.index) &&
        b.index >= 0 &&
        b.index < w.checklist.length &&
        typeof b.checked === "boolean",
      400,
      "Checklist item is unavailable.",
    );
    requireThat(
      w.checklist[b.index].checked === b.expected,
      409,
      "Refresh the checklist.",
    );
    const list = w.checklist.map((x, i) =>
      i === b.index ? { ...x, checked: b.checked } : x,
    );
    await db.query(
      "UPDATE work_items SET checklist=$4::jsonb WHERE firm=$1 AND matter=$2 AND id=$3",
      [f, m.id, w.id, JSON.stringify(list)],
    );
    await audit(db, ctx, op, w.id);
    return { ok: true };
  } else if (op === "work.revise" || op === "deadline.propose") {
    await permission(db, ctx, ["lawyer", "associate"]);
    const w = await one(
      db,
      "SELECT id,kind,status,due::text AS old_due FROM work_items WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",
      [f, m.id, uuid(b.id)],
    );
    requireThat(
      w &&
        ["deadline", "hearing", "appointment"].includes(w.kind) &&
        w.status !== "done",
      404,
      "Dated item unavailable.",
    );
    if (op === "deadline.propose") {
      await lawyer();
      requireThat(w.kind === "deadline", 400, "Choose a deadline.");
      b = {
        ...b,
        expected: b.expected ?? w.status,
        expectedDue: b.expectedDue ?? w.old_due,
      };
    }
    requireThat(
      w.status === b.expected && w.old_due === b.expectedDue,
      409,
      "The proposed date has changed. Reopen it before editing.",
    );
    const due = value(b.due, 10),
      source = value(b.source, 300),
      start = b.scheduled_start || null,
      end = b.scheduled_end || null;
    requireThat(
      /^\d{4}-\d{2}-\d{2}$/.test(due) && validTimes(w.kind, due, start, end),
      400,
      "Enter a valid proposal, source and time range.",
    );
    await db.query(
      "UPDATE work_items SET due=$4,source=$5,status='unconfirmed',scheduled_start=$6,scheduled_end=$7 WHERE firm=$1 AND matter=$2 AND id=$3",
      [f, m.id, w.id, due, source, start, end],
    );
    await audit(db, ctx, op, w.id);
    return { ok: true };
  } else if (op === "work.schedule") {
    await permission(db, ctx, ["lawyer", "associate"]);
    const w = await one(
      db,
      "SELECT id,kind,status FROM work_items WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",
      [f, m.id, uuid(b.id)],
    );
    requireThat(
      w && ["task", "callback"].includes(w.kind) && w.status !== "done",
      400,
      "Only open tasks and callbacks can be rescheduled here.",
    );
    const due = b.due || null,
      start = b.scheduled_start || null,
      end = b.scheduled_end || null;
    requireThat(
      (!due || /^\d{4}-\d{2}-\d{2}$/.test(due)) &&
        ((!start && !end) ||
          (due &&
            /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start || "") &&
            /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end || "") &&
            start < end)),
      400,
      "Enter a valid date and time range.",
    );
    await db.query(
      "UPDATE work_items SET due=$4,scheduled_start=$5,scheduled_end=$6 WHERE firm=$1 AND matter=$2 AND id=$3",
      [f, m.id, w.id, due, start, end],
    );
    await audit(db, ctx, op, w.id);
    return { ok: true };
  } else if (op === "work.add") {
    const k = choice(b.kind, [
      "task",
      "deadline",
      "callback",
      "folder",
      "hearing",
      "appointment",
      "note",
      "contact",
    ]);
    if (k === "note") await permission(db, ctx, ["lawyer", "associate"]);
    const due = b.due || null;
    requireThat(
      (!due || /^\d{4}-\d{2}-\d{2}$/.test(due)) &&
        (!["deadline", "hearing", "appointment"].includes(k) || due),
      400,
      "Enter a valid due date.",
    );
    const source = ["deadline", "folder", "hearing", "appointment"].includes(k)
      ? value(b.source, 300)
      : value(b.source || "", 300, 0);
    const start = b.scheduled_start || null,
      end = b.scheduled_end || null;
    requireThat(
      validTimes(k, due, start, end),
      400,
      "Time ranges are for hearings, appointments, tasks and callbacks. Enter a valid start and end.",
    );
    const lines = String(b.checklist || "")
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean);
    requireThat(lines.length <= 12, 400, "Use up to 12 checklist items.");
    const checklist = lines.map((x) => ({
      label: value(x, 160),
      checked: false,
    }));
    await db.query(
      "INSERT INTO work_items(firm,matter,id,kind,label,source,due,responsible,status,actor,scheduled_start,scheduled_end,checklist,next_step) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$8,$10,$11,$12::jsonb,$13)",
      [
        f,
        m.id,
        randomUUID(),
        k,
        value(b.label, 400),
        source,
        due,
        ctx.actor,
        ["deadline", "hearing", "appointment"].includes(k)
          ? "unconfirmed"
          : k === "folder"
            ? "received"
            : "open",
        start,
        end,
        JSON.stringify(checklist),
        value(b.next_step || "", 1000, 0),
      ],
    );
  } else if (op === "work.update") {
    const w = await one(
      db,
      "SELECT * FROM work_items WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",
      [f, m.id, uuid(b.id)],
    );
    requireThat(w, 404, "Work item unavailable.");
    if (w.kind === "note") await permission(db, ctx, ["lawyer", "associate"]);
    const next =
      w.kind === "folder"
        ? {
            received: "checked out",
            "checked out": "returned",
            returned: "checked out",
          }[w.status]
        : ["deadline", "hearing", "appointment"].includes(w.kind) &&
            w.status === "unconfirmed"
          ? "confirmed"
          : w.status !== "done"
            ? "done"
            : null;
    requireThat(
      next && b.expected === w.status,
      409,
      "Refresh the current status.",
    );
    if (next === "confirmed") {
      await lawyer();
      if (b.expectedDue !== undefined)
        requireThat(
          String(w.due).slice(0, 10) === b.expectedDue ||
            new Date(w.due).toISOString().slice(0, 10) === b.expectedDue,
          409,
          "The date changed. Reopen it before confirmation.",
        );
      if (b.expectedSource !== undefined)
        requireThat(
          w.source === b.expectedSource,
          409,
          "The source changed. Reopen it before confirmation.",
        );
    }
    await db.query(
      "UPDATE work_items SET status=$4 WHERE firm=$1 AND matter=$2 AND id=$3",
      [f, m.id, w.id, next],
    );
    await audit(db, ctx, "work." + next, w.id);
  } else requireThat(false, 404, "Unknown office action.");
  await audit(db, ctx, op, m.id);
  return { ok: true };
}

export async function exportWorkspace(db, ctx) {
  requireThat(
    ctx.plane === "office" && ctx.stepup,
    403,
    "Verify your identity to export.",
  );
  const data = await officeModel(db, ctx);
  // Export only the actor's current business projections. Never include invitations or credentials.
  const records = Object.fromEntries(
    [
      "inquiries",
      "matters",
      "work",
      "files",
      "workingDocuments",
      "shared",
      "finance",
      "research",
    ]
      .filter((k) => k in data)
      .map((k) => [k, data[k]]),
  );
  if (data.ledger)
    records.ledger = data.ledger.map(
      ({ id, matter, kind, category, label, centavos, created_at }) => ({
        id,
        matter,
        kind,
        category,
        label,
        centavos,
        created_at,
      }),
    );
  await audit(db, ctx, "office.exported", ctx.actor);
  return { firm: ctx.firm, exportedAt: new Date().toISOString(), records };
}

function validTimes(kind, due, start, end) {
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  return (
    (!start && !end) ||
    Boolean(
      due &&
      ["task", "callback", "appointment", "hearing"].includes(kind) &&
      time.test(start || "") &&
      time.test(end || "") &&
      start < end,
    )
  );
}
