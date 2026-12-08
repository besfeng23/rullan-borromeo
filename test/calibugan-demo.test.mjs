import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { seedDemo } from "../demo/seed.mjs";
import { transaction } from "../app/queries.mjs";
import { officeAction, officeModel, publishedInquiry } from "../app/office.mjs";
test("complete sample inquiry, reviewed conversion, work, client projection and tenant denial", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(await readFile("db/001.sql", "utf8"));
    await pg.exec(await readFile("db/002.sql", "utf8"));
    await pg.exec(await readFile("db/003.sql", "utf8"));
    await pg.exec(await readFile("db/004.sql", "utf8"));
    await pg.exec(await readFile("db/005.sql", "utf8"));
    await pg.exec(await readFile("db/006.sql", "utf8"));
    await pg.exec(await readFile("db/007.sql", "utf8"));
    const store = { transaction: (fn) => pg.transaction(fn) },
      firms = await seedDemo(store),
      f = firms[0];
    const ctx = (firm, actor) => ({
      plane: "office",
      firm: firm.id,
      actor,
      email: actor + "@example.test",
      stepup: true,
      verified: true,
    });
    const lawyer = ctx(f, "lawyer"),
      client = ctx(f, "client"),
      other = ctx(firms[1], "lawyer");
    const act = (c, op, b) =>
      transaction(store, c, (db) => officeAction(db, c, op, b));
    const model = (c) => transaction(store, c, (db) => officeModel(db, c));
    const initial = await model(lawyer);
    const agreement = initial.matters.find(
      (m) => m.file_ref === "MAT-2026-014",
    );
    assert.ok(agreement);
    const scheduled = initial.work.find(
      (w) => w.label === "Review settlement agreement",
    );
    assert.equal(scheduled.scheduled_start.slice(0, 5), "11:00");
    assert.equal(scheduled.checklist.length, 3);
    await act(lawyer, "work.check", {
      matter: agreement.id,
      id: scheduled.id,
      index: 0,
      expected: false,
      checked: true,
    });
    assert.equal(
      (await model(lawyer)).work.find((w) => w.id === scheduled.id).checklist[0]
        .checked,
      true,
    );
    await assert.rejects(
      act(other, "work.check", {
        matter: agreement.id,
        id: scheduled.id,
        index: 0,
        expected: true,
        checked: false,
      }),
    );
    const doc = initial.workingDocuments.find((d) => d.matter === agreement.id);
    assert.ok(doc.body.includes("agreement"));
    assert.ok(
      !(await model(other)).workingDocuments.some(
        (d) => d.matter === agreement.id,
      ),
    );
    const created = await act(lawyer, "document.add", {
      matter: agreement.id,
      name: "Test working document",
      body: "Sample working document text",
      review_note: "Review this text.",
    });
    assert.ok(created.id);
    const saved = (await model(lawyer)).workingDocuments.find(
      (d) => d.id === created.id,
    );
    await act(lawyer, "document.edit", {
      matter: agreement.id,
      id: created.id,
      expected: new Date(saved.updated_at).toISOString(),
      name: saved.name,
      body: "Updated sample document text",
      review_note: "Revised.",
    });
    assert.equal(
      (await model(lawyer)).workingDocuments.find((d) => d.id === created.id)
        .body,
      "Updated sample document text",
    );
    await assert.rejects(
      act(other, "document.add", {
        matter: agreement.id,
        name: "Unauthorized",
        body: "Denied",
      }),
    );
    assert.equal((await model(client)).workingDocuments, undefined);
    await act(lawyer, "work.schedule", {
      matter: agreement.id,
      id: scheduled.id,
      due: "2030-01-02",
      scheduled_start: "10:00",
      scheduled_end: "10:30",
    });
    assert.equal(
      (await model(lawyer)).work
        .find((w) => w.id === scheduled.id)
        .scheduled_start.slice(0, 5),
      "10:00",
    );
    const intake = { plane: "intake", firm: f.id };
    const receipt = await transaction(store, intake, (db) =>
      publishedInquiry(
        db,
        intake,
        f.slug + ".example.test",
        {
          request: randomUUID(),
          name: "Fictional Demo",
          email: "demo@example.test",
          otherParty: "Sample Other Party",
          summary: "Fictional agreement review.",
          notice: "demo-v1",
          consent: true,
        },
        "test-calibugan",
      ),
    );
    assert.ok(receipt.receipt);
    const inquiry = (await model(lawyer)).inquiries.find(
      (i) => i.name === "Fictional Demo",
    );
    assert.ok(inquiry);
    assert.ok(!(await model(other)).inquiries.some((i) => i.id === inquiry.id));
    await assert.rejects(
      act(lawyer, "matter.convert", {
        inquiry: inquiry.id,
        title: "Premature conversion",
      }),
    );
    const matches = await act(lawyer, "conflict.search", {
      inquiry: inquiry.id,
      term: "Sample Other Party",
    });
    assert.ok(Array.isArray(matches.candidates));
    await act(lawyer, "conflict.record", {
      inquiry: inquiry.id,
      outcome: "clear",
      rationale: "Fictional parties reviewed.",
    });
    await act(lawyer, "engagement.record", {
      inquiry: inquiry.id,
      outcome: "approved",
      rationale: "Fictional engagement approved.",
    });
    const { matter } = await act(lawyer, "matter.convert", {
      inquiry: inquiry.id,
      title: "Fictional test matter",
    });
    assert.ok(matter);
    assert.equal(
      (
        await act(lawyer, "matter.convert", {
          inquiry: inquiry.id,
          title: "Fictional test matter",
        })
      ).matter,
      matter,
    );
    await act(lawyer, "work.add", {
      matter,
      kind: "deadline",
      label: "Check fictional due date",
      due: "2030-01-01",
      source: "Fictional source",
    });
    const work = (await model(lawyer)).work.find((w) => w.matter === matter);
    assert.equal(work.status, "unconfirmed");
    await act(lawyer, "work.update", {
      matter,
      id: work.id,
      expected: "unconfirmed",
    });
    assert.equal(
      (await model(lawyer)).work.find((w) => w.id === work.id).status,
      "confirmed",
    );
    await assert.rejects(
      act(other, "work.add", {
        matter,
        kind: "task",
        label: "Unauthorized mutation",
      }),
    );
    await act(lawyer, "release.add", {
      matter,
      audience: "client",
      email: "client@example.test",
      body: "Fictional client-only update",
    });
    const projection = await model(client);
    assert.ok(
      projection.shared.some((x) => x.body === "Fictional client-only update"),
    );
    assert.equal(projection.matters, undefined);
    assert.equal(projection.inquiries, undefined);
    assert.equal(projection.work, undefined);
    const grant = (await model(lawyer)).grants.find((g) => g.matter === matter);
    await act(lawyer, "release.revoke", { matter, id: grant.id });
    assert.ok(
      !(await model(client)).shared.some(
        (x) => x.body === "Fictional client-only update",
      ),
    );
  } finally {
    await pg.close();
  }
});
