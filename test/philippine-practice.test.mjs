import { before, after, test, describe } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { seedDemo } from "../demo/seed.mjs";
import { transaction } from "../app/queries.mjs";
import {
  officeAction,
  officeModel,
  publishedInquiry,
  exportWorkspace,
} from "../app/office.mjs";
import {
  publicPractice,
  downloadRelease,
  privateProof,
} from "../app/practice.mjs";

const migrate = async (db, versions) => {
  for (const i of versions)
    await db.exec(await readFile("db/00" + i + ".sql", "utf8"));
};
const ctx = (firm, actor, email = actor + "@example.test") => ({
  firm,
  plane: "office",
  actor,
  email,
  verified: true,
  stepup: true,
  previewClient: actor === "client",
});
describe("Bohol private practice · assigned attorney and release-only client", () => {
  let pg,
    store,
    f,
    other,
    lawyer,
    associate,
    client,
    wrong,
    model,
    matter,
    second,
    initial;
  const run = (c, fn) => transaction(store, c, fn);
  const act = (c, op, b = {}) => run(c, (db) => officeAction(db, c, op, b));
  const site = () =>
    run({ plane: "intake", firm: f.id }, (db) =>
      publicPractice(db, { plane: "intake", firm: f.id }),
    );
  const add = (c, kind, b = {}) =>
    act(c, "release.add", {
      matter: matter.id,
      audience: "client",
      email: client.email,
      kind,
      approved: true,
      body: "Explicitly reviewed client text.",
      ...b,
    });
  before(async () => {
    pg = new PGlite();
    await migrate(pg, [1, 2, 3, 4, 5, 6, 7]);
    store = { transaction: (fn) => pg.transaction(fn) };
    [f, other] = await seedDemo(store);
    lawyer = ctx(f.id, "lawyer");
    associate = ctx(f.id, "associate");
    client = ctx(f.id, "client");
    wrong = ctx(f.id, "client", "second@office.example");
    model = (c) => run(c, (db) => officeModel(db, c));
    initial = await model(lawyer);
    matter = initial.matters.find((m) => m.file_ref === "MAT-2026-014");
    second = initial.matters.find((m) => m.file_ref === "MAT-2026-015");
  });
  after(async () => {
    if (pg) await pg.close();
  });
  test("fresh sample includes exactly the three Bohol matters, both decision types and a genuine party-name match", async () => {
    assert.deepEqual(initial.matters.map((m) => m.file_ref).sort(), [
      "MAT-2026-014",
      "MAT-2026-015",
      "MAT-2026-016",
    ]);
    assert.ok(matter.title.includes("Panglao"));
    assert.ok(second.title.includes("Tagbilaran"));
    assert.ok(initial.work.some((x) => x.status === "unconfirmed"));
    const i = initial.inquiries.find((x) => x.name === "Carlos Bautista");
    assert.ok(i);
    assert.match(i.email, /\.example$/);
    const { candidates } = await act(lawyer, "conflict.search", {
      inquiry: i.id,
      term: i.other_party,
    });
    assert.ok(candidates.some((x) => x.name === "Bohol Coastal Ventures"));
    assert.ok(!candidates.some((x) => x.id === i.id));
  });
  test("intake follow-up records owner, due date and reply without clearing conflicts or leaking to clients", async () => {
    const request = initial.inquiries.find((x) => x.name === "Carlos Bautista");
    const secondLawyer = ctx(other.id, "lawyer");
    const coordinator = ctx(f.id, "coordinator");
    const payload = {
      inquiry: request.id,
      owner: "coordinator",
      due: "2031-07-20",
      state: "scheduled",
    };
    await assert.rejects(
      act(lawyer, "intake.followup", { ...payload, owner: "client" }),
      /active attorney or coordinator/,
    );
    await assert.rejects(
      act(lawyer, "intake.followup", { ...payload, due: "2031-02-30" }),
      /valid follow-up date/,
    );
    await assert.rejects(
      act(lawyer, "intake.followup", { ...payload, due: "" }),
      /valid follow-up date/,
    );
    await assert.rejects(
      act(secondLawyer, "intake.followup", payload),
      /Inquiry unavailable/,
    );
    await assert.rejects(
      act(associate, "intake.followup", payload),
      /office permission/,
    );
    await assert.rejects(
      act(client, "intake.followup", payload),
      /office permission/,
    );
    await act(lawyer, "intake.followup", payload);
    const refreshed = (await model(coordinator)).inquiries.find(
      (x) => x.id === request.id,
    );
    assert.equal(refreshed.followup_due, payload.due);
    assert.equal(refreshed.followup_owner, "coordinator");
    assert.equal(refreshed.followup_state, "scheduled");
    assert.equal(refreshed.conflict, request.conflict);
    assert.equal(refreshed.engagement, request.engagement);
    assert.equal((await model(client)).inquiries, undefined);
    assert.equal(
      (await model(secondLawyer)).inquiries.some((x) => x.id === request.id),
      false,
    );
    await act(coordinator, "intake.followup", { ...payload, state: "replied" });
    assert.equal(
      (await model(lawyer)).inquiries.find((x) => x.id === request.id)
        .followup_state,
      "replied",
    );
  });
  test("Google links are matter links only, scoped to assigned office staff and never sent to clients", async () => {
    const source =
      "https://docs.google.com/document/u/0/d/FictionalDriveDoc123/edit?usp=sharing&resourcekey=0-fictional";
    const payload = {
      matter: matter.id,
      title: "Fictional Estate Agreement",
      url: source,
    };
    const otherCounsel = ctx(other.id, "lawyer");
    const unassigned = ctx(f.id, "unassigned-associate");
    await pg.query(
      "INSERT INTO legal_platform.memberships(firm,actor,email,roles) VALUES($1,$2,$3,ARRAY['associate'])",
      [f.id, unassigned.actor, unassigned.email],
    );
    await assert.rejects(
      act(otherCounsel, "google.link.add", payload),
      /Matter unavailable/,
    );
    await assert.rejects(
      act(unassigned, "google.link.add", payload),
      /Matter unavailable/,
    );
    await assert.rejects(
      act(client, "google.link.add", payload),
      /office permission/,
    );
    await assert.rejects(
      act(lawyer, "google.link.add", {
        ...payload,
        url: "https://docs.google.com.evil.example/document/d/FictionalDriveDoc123/edit",
      }),
      /Use a Google Docs/,
    );
    await act(lawyer, "google.link.add", payload);
    const link = (await model(lawyer)).googleLinks.find(
      (x) => x.title === payload.title,
    );
    assert.equal(
      link.url,
      "https://docs.google.com/document/d/FictionalDriveDoc123/edit?resourcekey=0-fictional",
    );
    assert.equal(link.matter, matter.id);
    assert.equal((await model(client)).googleLinks, undefined);
    assert.equal(
      (await model(otherCounsel)).googleLinks.some((x) => x.id === link.id),
      false,
    );
    assert.equal(
      (await model(unassigned)).googleLinks.some((x) => x.id === link.id),
      false,
    );
    await assert.rejects(
      act(lawyer, "google.link.add", payload),
      /already linked/,
    );
    await assert.rejects(
      act(lawyer, "google.link.remove", { matter: second.id, id: link.id }),
      /no longer available/,
    );
    await act(lawyer, "google.link.remove", { matter: matter.id, id: link.id });
    assert.equal((await model(lawyer)).googleLinks.length, 0);
  });
  test("public submission records consent and particulars, retries once and leaves different payloads untouched", async () => {
    const c = { plane: "intake", firm: f.id },
      host = f.slug + ".example.test",
      b = {
        name: "Fixture Public",
        email: "visitor@bohol.example",
        otherParty: "Primary Example",
        parties: ["Another Party"],
        summary: "Synthetic lease question.",
        category: "Lease",
        mode: "Online",
        contactChannel: "Email",
        notice: "demo-v1",
        consent: true,
        request: randomUUID(),
      };
    const submit = (x) =>
      run(c, (db) => publishedInquiry(db, c, host, x, "test-intake"));
    await assert.rejects(submit({ ...b, consent: false }), /privacy/i);
    await assert.rejects(
      submit({ ...b, email: "live@gmail.com" }),
      /fictional/i,
    );
    const a = await submit(b),
      b2 = await submit(b);
    assert.deepEqual(a, b2);
    assert.deepEqual(Object.keys(a), ["receipt"]);
    await assert.rejects(submit({ ...b, category: "Different" }));
    const stored = (await model(lawyer)).inquiries.filter(
      (i) => i.id === a.receipt,
    );
    assert.equal(stored.length, 1);
    assert.deepEqual(stored[0].particulars, {
      category: "Lease",
      mode: "Online",
      contactChannel: "Email",
      parties: ["Primary Example", "Another Party"],
      consent: true,
    });
    const carlos = initial.inquiries.find((i) => i.name === "Carlos Bautista");
    assert.ok(
      (
        await act(lawyer, "conflict.search", {
          inquiry: carlos.id,
          term: "Another Party",
        })
      ).candidates.some((x) => x.id === a.receipt),
    );
  });
  test("public credential opt-in is OFF initially; confirmed-only private pleading data never enters the public profile or exports", async () => {
    const initial = await site();
    assert.equal(initial.credentialsOptIn, false);
    assert.deepEqual(initial.credentials, []);
    assert.equal(initial.mode, "solo");
    assert.deepEqual((await model(lawyer)).practice.confirmed, []);
    await assert.rejects(
      act(associate, "practice.save", { mode: "firm" }),
      /permission/i,
    );
    await act(lawyer, "practice.save", {
      mode: "firm",
      firmName: "Fictional named practice",
      address: "Private sample address",
      ibp: "SYNTHETIC-IBP-A",
      ptr: "SYNTHETIC-PTR-X",
      credentialsOptIn: true,
      confirmed: ["roll", "ibp", "firmName"],
    });
    const pub = await site();
    assert.equal(pub.displayName, "Fictional named practice");
    assert.ok(pub.credentials.some((x) => x.value === "82564"));
    assert.doesNotMatch(
      JSON.stringify(pub),
      /SYNTHETIC-IBP|SYNTHETIC-PTR|Private sample address/,
    );
    const n = await act(lawyer, "practice.pleading");
    assert.equal(n.complete, false);
    assert.match(n.text, /SYNTHETIC-IBP-A/);
    assert.doesNotMatch(n.text, /SYNTHETIC-PTR|Private sample address/);
    assert.match(n.text, /Incomplete/);
    assert.equal((await model(wrong)).practice, undefined);
    assert.doesNotMatch(
      JSON.stringify(await run(lawyer, (db) => exportWorkspace(db, lawyer))),
      /SYNTHETIC-IBP|SYNTHETIC-PTR|Private sample address/,
    );
    await act(lawyer, "practice.save", {
      credentialsOptIn: false,
      mode: "solo",
    });
    assert.deepEqual((await site()).credentials, []);
  });
  test("professional fees and expenses are independent integer-centavo records; supporting proof is assigned-lawyer-only", async () => {
    const proof = {
      name: "sample.pdf",
      mime: "application/pdf",
      data: "JVBERi0xLjQKJUVPRgo=",
    };
    const item = {
      matter: matter.id,
      kind: "expense",
      category: "Certified true copy",
      label: "Certified copy",
      centavos: 8325,
      proofSource: "BDO",
      proofReference: "PRIVATE-REFERENCE",
      proof,
    };
    const { id } = await act(lawyer, "ledger.add", item);
    assert.equal(
      (await model(lawyer)).ledger.find((x) => x.id === id).centavos,
      8325,
    );
    assert.deepEqual(
      await run(lawyer, (db) => privateProof(db, lawyer, id)),
      proof,
    );
    assert.equal((await model(associate)).ledger, undefined);
    await assert.rejects(run(client, (db) => privateProof(db, client, id)));
    const otherLaw = ctx(other.id, "lawyer");
    await assert.rejects(run(otherLaw, (db) => privateProof(db, otherLaw, id)));
    await assert.rejects(
      act(lawyer, "ledger.add", { ...item, centavos: 23.5 }),
    );
    await assert.rejects(act(lawyer, "ledger.add", { ...item, kind: "fee" }));
    await assert.rejects(act(associate, "ledger.add", item));
    const ex = await run(lawyer, (db) => exportWorkspace(db, lawyer));
    assert.ok(ex.records.ledger.some((x) => x.id === id));
    assert.doesNotMatch(JSON.stringify(ex), /PRIVATE-REFERENCE|JVBERi0x/);
    const g = await add(lawyer, "fee", {
      title: "Approved statement",
      body: "Professional fees ₱150.00; expenses ₱83.25.",
    });
    const asClient = await model(client);
    assert.equal(asClient.ledger, undefined);
    assert.match(asClient.shared.find((x) => x.id === g.id).body, /₱83.25/);
    assert.doesNotMatch(JSON.stringify(asClient), /PRIVATE-REFERENCE|JVBERi0x/);
  });
  test("matter-linked research remains private, permits source sites, and rejects executable or unrelated URLs", async () => {
    const b = {
      matter: matter.id,
      title: "Check authority",
      url: "https://elibrary.judiciary.gov.ph/",
      note: "PRIVATE-RESEARCH-ONLY",
    };
    const { id } = await act(lawyer, "research.add", b);
    assert.ok((await model(associate)).research.some((x) => x.id === id));
    assert.equal((await model(client)).research, undefined);
    await assert.rejects(
      act(lawyer, "research.add", { ...b, url: "javascript:alert(1)" }),
    );
    await assert.rejects(
      act(lawyer, "research.add", {
        ...b,
        url: "https://lawphil.net.other.example/",
      }),
    );
    await assert.rejects(act(ctx(other.id, "lawyer"), "research.add", b));
    assert.doesNotMatch(
      JSON.stringify(await model(client)),
      /PRIVATE-RESEARCH/,
    );
  });
  test("typed release snapshots require counsel's intent, do not expose working drafts and disappear on revoke, including direct downloads", async () => {
    const d = initial.workingDocuments.find((x) => x.matter === matter.id);
    await assert.rejects(add(associate, "document", { sourceId: d.id }));
    await assert.rejects(
      add(lawyer, "document", { sourceId: d.id, approved: false }),
    );
    await assert.rejects(
      add(lawyer, "document", { matter: second.id, sourceId: d.id }),
    );
    await assert.rejects(add(lawyer, "raw-note"));
    await assert.rejects(add(lawyer, "fee", { sourceId: d.id }));
    const { id } = await add(lawyer, "document", {
      sourceId: d.id,
      title: "Approved extract",
      body: "Approved paragraphs only.",
    });
    const p = await model(client),
      item = p.shared.find((x) => x.id === id);
    assert.ok(item);
    assert.deepEqual(
      Object.keys(item).sort(),
      [
        "body",
        "created_at",
        "date",
        "id",
        "kind",
        "matter",
        "matterLabel",
        "stage",
        "title",
      ].sort(),
    );
    assert.equal(p.workingDocuments, undefined);
    assert.equal(p.work, undefined);
    assert.equal(p.inquiries, undefined);
    assert.equal(
      (await run(client, (db) => downloadRelease(db, client, id))).text,
      "Approved paragraphs only.",
    );
    await assert.rejects(run(wrong, (db) => downloadRelease(db, wrong, id)));
    await assert.rejects(
      run(ctx(other.id, "client"), (db) =>
        downloadRelease(db, ctx(other.id, "client"), id),
      ),
    );
    assert.ok(!(await model(wrong)).shared.some((x) => x.id === id));
    const wrongSql = await run(wrong, (db) =>
      db.query("SELECT id FROM releases WHERE id=$1", [id]),
    );
    assert.equal(wrongSql.rows.length, 0);
    assert.equal(
      (await run(client, (db) => db.query("SELECT rationale FROM decisions")))
        .rows.length,
      0,
    );
    await act(lawyer, "release.revoke", { matter: matter.id, id });
    assert.ok(!(await model(client)).shared.some((x) => x.id === id));
    await assert.rejects(run(client, (db) => downloadRelease(db, client, id)));
  });
  test("proposed hearing dates are not shared; only a lawyer confirms; revision retracts the earlier snapshot", async () => {
    await act(lawyer, "work.add", {
      matter: matter.id,
      kind: "hearing",
      label: "Synthetic scheduled hearing",
      due: "2031-02-10",
      source: "Synthetic court order",
      scheduled_start: "08:00",
      scheduled_end: "08:30",
    });
    const w = (await model(lawyer)).work.find(
      (x) => x.label === "Synthetic scheduled hearing",
    );
    assert.equal(w.status, "unconfirmed");
    await assert.rejects(add(lawyer, "milestone", { sourceId: w.id }));
    await assert.rejects(
      act(associate, "work.update", {
        matter: matter.id,
        id: w.id,
        expected: "unconfirmed",
      }),
    );
    await assert.rejects(
      act(lawyer, "work.update", {
        matter: matter.id,
        id: w.id,
        expected: "unconfirmed",
        expectedDue: "2031-02-11",
      }),
    );
    await act(lawyer, "work.update", {
      matter: matter.id,
      id: w.id,
      expected: "unconfirmed",
      expectedDue: "2031-02-10",
      expectedSource: "Synthetic court order",
    });
    const g = await add(lawyer, "milestone", {
      sourceId: w.id,
      title: "Confirmed appearance",
    });
    assert.equal(
      (await model(client)).shared.find((x) => x.id === g.id).date,
      "2031-02-10",
    );
    await assert.rejects(
      act(lawyer, "work.revise", {
        matter: matter.id,
        id: w.id,
        due: "2031-03-07",
        source: "Amended synthetic order",
        expected: "confirmed",
        expectedDue: "2031-02-11",
      }),
    );
    await act(lawyer, "work.revise", {
      matter: matter.id,
      id: w.id,
      due: "2031-03-07",
      source: "Amended synthetic order",
      expected: "confirmed",
      expectedDue: "2031-02-10",
    });
    assert.ok(!(await model(client)).shared.some((x) => x.id === g.id));
    assert.equal(
      (await model(lawyer)).work.find((x) => x.id === w.id).status,
      "unconfirmed",
    );
  });
  test("a client with no active grants gets an empty private-preview state; arbitrary unauthenticated identities remain denied", async () => {
    const empty = await model(wrong);
    assert.deepEqual(empty.shared, []);
    await assert.rejects(model({ ...wrong, previewClient: false }));
    assert.equal(empty.matters, undefined);
  });
});
test("in-place v3 migration preserves pre-existing user data and grants; no shadow state is seeded", async () => {
  const pg = new PGlite();
  try {
    await migrate(pg, [1, 2, 3]);
    const f = randomUUID(),
      i = randomUUID(),
      m = randomUUID(),
      g = randomUUID();
    await pg.exec("SET search_path TO legal_platform,pg_catalog");
    await pg.query(
      "INSERT INTO firms(id,name,slug,status) VALUES($1,'V3 saved fixture','v3','active')",
      [f],
    );
    await pg.query(
      "INSERT INTO memberships(firm,actor,email,roles) VALUES($1,'lawyer','lawyer@example.test',ARRAY['lawyer'])",
      [f],
    );
    await pg.query(
      "INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice) VALUES($1,$2,$3,'Edited before migration','owner@example.test','','Existing review','demo-v1')",
      [f, i, randomUUID()],
    );
    await pg.query(
      "INSERT INTO matters(firm,id,inquiry,title,lawyer) VALUES($1,$2,$3,'Do not overwrite','lawyer')",
      [f, m, i],
    );
    await pg.query("INSERT INTO assignments VALUES($1,$2,'lawyer')", [f, m]);
    await pg.query(
      "INSERT INTO releases(firm,matter,id,audience,recipient,body) VALUES($1,$2,$3,'client','client@example.test','Already approved before upgrade')",
      [f, m, g],
    );
    await migrate(pg, [4, 5, 6, 7]);
    const store = { transaction: (f) => pg.transaction(f) },
      l = ctx(f, "lawyer"),
      c = ctx(f, "client");
    const initial = await transaction(store, l, (db) => officeModel(db, l));
    assert.equal(initial.matters.length, 1);
    assert.equal(initial.matters[0].title, "Do not overwrite");
    assert.equal(initial.inquiries[0].name, "Edited before migration");
    const old = (await transaction(store, c, (db) => officeModel(db, c)))
      .shared;
    assert.equal(old.length, 1);
    assert.equal(old[0].kind, "update");
    assert.equal(old[0].body, "Already approved before upgrade");
    assert.deepEqual(initial.ledger, []);
    assert.equal(initial.practice.credentialsOptIn, false);
  } finally {
    await pg.close();
  }
});
