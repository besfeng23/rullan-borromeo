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
  const r = await one(
    db,
    "SELECT receive_inquiry($1,$2,$3,$4,$5,$6,$7,$8,$9) AS receipt",
    [
      host,
      uuid(b.request),
      value(b.name, 120),
      email(b.email),
      value(b.otherParty || "", 180, 0),
      value(b.summary, 600),
      value(b.notice, 60),
      digest(ctx.firm + ":" + limiter),
      id,
    ],
  );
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
  const shared = await many(
    db,
    "SELECT id,matter,body,created_at FROM releases WHERE firm=$1 AND recipient=$2 AND audience='client' AND NOT revoked ORDER BY created_at DESC",
    [f, ctx.email],
  );
  if (!m) {
    requireThat(
      shared.length,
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
    out.inquiries = await many(
      db,
      `SELECT i.id,i.name,i.email,i.other_party,i.summary,i.created_at,(SELECT d.outcome FROM decisions d WHERE d.firm=i.firm AND d.inquiry=i.id AND stage='conflict' ORDER BY d.created_at DESC LIMIT 1) AS conflict,(SELECT d.outcome FROM decisions d WHERE d.firm=i.firm AND d.inquiry=i.id AND stage='engagement' ORDER BY d.created_at DESC LIMIT 1) AS engagement, converted_inquiry(i.id) AS converted FROM inquiries i WHERE i.firm=$1 ORDER BY i.created_at DESC LIMIT 200`,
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
      out.files = await many(
        db,
        "SELECT mf.id,mf.matter,mf.name,mf.mime,mf.checked FROM matter_files mf JOIN assignments a ON a.firm=mf.firm AND a.matter=mf.matter WHERE mf.firm=$1 AND a.actor=$2 AND mf.owner_actor=$2",
        [f, actor],
      );
    if (has("lawyer", "associate")) out.workingDocuments = await many(db,"SELECT d.id,d.matter,d.name,d.body,d.review_note,d.updated_at,d.created_at FROM working_documents d JOIN assignments a ON a.firm=d.firm AND a.matter=d.matter WHERE d.firm=$1 AND a.actor=$2 ORDER BY d.updated_at DESC",[f,actor]);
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
      "SELECT r.id,r.matter,r.audience,r.recipient,r.revoked FROM releases r JOIN assignments a ON a.firm=r.firm AND a.matter=r.matter WHERE r.firm=$1 AND a.actor=$2",
      [f, actor],
    );
  return out;
}
export async function officeAction(db, ctx, op, b) {
  requireThat(
    ctx.plane === "office",
    403,
    "Firm office authorization is required.",
  );
  const f = ctx.firm;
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
          `SELECT id,name,other_party FROM inquiries WHERE firm=$1 AND id<>$2 AND (position(lower($3) IN lower(name))>0 OR position(lower($3) IN lower(other_party))>0) ORDER BY created_at DESC LIMIT 30`,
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
  const m = await matterAccess(db, ctx, b.matter);
  const lawyer = () => permission(db, ctx, ["lawyer"], true);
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
    if (op === "release.add") {
      const a = choice(b.audience, ["client", "finance"]),
        recipient = email(b.email);
      if (a === "finance")
        requireThat(
          await one(
            db,
            "SELECT 1 FROM memberships WHERE firm=$1 AND email=$2 AND active AND 'finance'=ANY(roles)",
            [f, recipient],
          ),
          400,
          "Choose an active finance recipient.",
        );
      await db.query(
        "INSERT INTO releases(firm,matter,id,audience,recipient,body) VALUES($1,$2,$3,$4,$5,$6)",
        [f, m.id, randomUUID(), a, recipient, value(b.body, 2400)],
      );
    } else
      await db.query(
        "UPDATE releases SET revoked=true WHERE firm=$1 AND matter=$2 AND id=$3",
        [f, m.id, uuid(b.id)],
      );
  } else if (op === "document.add" || op === "document.edit") {
    await permission(db,ctx,["lawyer","associate"]);
    const name=value(b.name,180),body=value(b.body,16000),review=value(b.review_note||"",1000,0);
    if(op==="document.add"){
      const id=randomUUID();
      await db.query("INSERT INTO working_documents(firm,matter,id,name,body,review_note,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)",[f,m.id,id,name,body,review,ctx.actor]);
      await audit(db,ctx,op,id);return {id};
    }
    const d=await one(db,"SELECT id,updated_at FROM working_documents WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",[f,m.id,uuid(b.id)]);
    requireThat(d,404,"Working document unavailable.");
    requireThat(new Date(d.updated_at).toISOString()===b.expected,409,"The document has changed; reopen it before editing.");
    await db.query("UPDATE working_documents SET name=$4,body=$5,review_note=$6,updated_at=now() WHERE firm=$1 AND matter=$2 AND id=$3",[f,m.id,d.id,name,body,review]);
    await audit(db,ctx,op,d.id);return {id:d.id};
  } else if (op === "work.check") {
    await permission(db,ctx,["lawyer","associate"]);
    const w=await one(db,"SELECT id,checklist,status FROM work_items WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",[f,m.id,uuid(b.id)]);
    requireThat(w&&w.status!=="done"&&Number.isInteger(b.index)&&b.index>=0&&b.index<w.checklist.length&&typeof b.checked==="boolean",400,"Checklist item is unavailable.");
    requireThat(w.checklist[b.index].checked===b.expected,409,"Refresh the checklist.");
    const list=w.checklist.map((x,i)=>i===b.index?{...x,checked:b.checked}:x);
    await db.query("UPDATE work_items SET checklist=$4::jsonb WHERE firm=$1 AND matter=$2 AND id=$3",[f,m.id,w.id,JSON.stringify(list)]);
    await audit(db,ctx,op,w.id);return {ok:true};
  } else if (op === "work.schedule") {
    await permission(db,ctx,["lawyer","associate"]);
    const w=await one(db,"SELECT id,kind,status FROM work_items WHERE firm=$1 AND matter=$2 AND id=$3 FOR UPDATE",[f,m.id,uuid(b.id)]);
    requireThat(w&&["task","callback"].includes(w.kind)&&w.status!=="done",400,"Only open tasks and callbacks can be rescheduled here.");
    const due=b.due||null,start=b.scheduled_start||null,end=b.scheduled_end||null;
    requireThat((!due||/^\d{4}-\d{2}-\d{2}$/.test(due))&&((!start&&!end)||(due&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start||"")&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end||"")&&start<end)),400,"Enter a valid date and time range.");
    await db.query("UPDATE work_items SET due=$4,scheduled_start=$5,scheduled_end=$6 WHERE firm=$1 AND matter=$2 AND id=$3",[f,m.id,w.id,due,start,end]);
    await audit(db,ctx,op,w.id);return {ok:true};
  } else if (op === "work.add") {
    const k = choice(b.kind, [
      "task",
      "deadline",
      "callback",
      "folder",
      "note",
      "contact",
    ]);
    if (k === "note") await permission(db, ctx, ["lawyer", "associate"]);
    const due = b.due || null;
    requireThat(
      (!due || /^\d{4}-\d{2}-\d{2}$/.test(due)) && (k !== "deadline" || due),
      400,
      "Enter a valid due date.",
    );
    const source =
      k === "deadline" || k === "folder"
        ? value(b.source, 300)
        : value(b.source || "", 300, 0);
    const start=b.scheduled_start||null,end=b.scheduled_end||null;
    requireThat((!start&&!end)||(due&&["task","callback"].includes(k)&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start||"")&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end||"")&&start<end),400,"Time ranges are for scheduled tasks and callbacks. Enter a valid start and end.");
    const lines=String(b.checklist||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    requireThat(lines.length<=12,400,"Use up to 12 checklist items.");
    const checklist=lines.map(x=>({label:value(x,160),checked:false}));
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
        k === "deadline" ? "unconfirmed" : k === "folder" ? "received" : "open",
        start,end,JSON.stringify(checklist),value(b.next_step||"",1000,0),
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
        : w.kind === "deadline" && w.status === "unconfirmed"
          ? "confirmed"
          : w.status !== "done"
            ? "done"
            : null;
    requireThat(
      next && b.expected === w.status,
      409,
      "Refresh the current status.",
    );
    if (next === "confirmed") await lawyer();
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
    ["inquiries", "matters", "work", "files", "workingDocuments", "shared", "finance"]
      .filter((k) => k in data)
      .map((k) => [k, data[k]]),
  );
  await audit(db, ctx, "office.exported", ctx.actor);
  return { firm: ctx.firm, exportedAt: new Date().toISOString(), records };
}
