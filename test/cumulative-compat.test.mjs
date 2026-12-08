import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { transaction } from "../app/queries.mjs";
import { officeAction, officeModel } from "../app/office.mjs";
import { downloadRelease } from "../app/practice.mjs";

test("the exact prior cumulative v4 data, approved statement, binary file and recipient survive the v5 upgrade", async () => {
  const pg = new PGlite();
  try {
    for (const n of [1, 2, 3, 4])
      await pg.exec(await readFile("db/00" + n + ".sql", "utf8"));
    await pg.exec("SET search_path TO legal_platform,pg_catalog");
    const [f, i, m, g, fee, study, statement, work, deadline] = Array.from(
        { length: 9 },
        () => randomUUID(),
      ),
      q = (s, args) => pg.query(s, args);
    await q(
      "INSERT INTO firms(id,name,slug,status) VALUES($1,'Synthetic local practice','testv4','active')",
      [f],
    );
    await q(
      "INSERT INTO memberships(firm,actor,email,roles) VALUES($1,'lawyer','lawyer@example.test',ARRAY['lawyer'])",
      [f],
    );
    await q(
      "INSERT INTO inquiries(firm,id,request_id,name,email,other_party,summary,notice) VALUES($1,$2,$3,'Pending original consultation','client@example.test','Party','Before upgrade','demo-v1')",
      [f, i, randomUUID()],
    );
    await q(
      "INSERT INTO inquiry_details(firm,inquiry,details) VALUES($1,$2,$3::jsonb)",
      [
        f,
        i,
        JSON.stringify({
          consultationMode: "Online Video",
          category: "Original category",
        }),
      ],
    );
    await q(
      "INSERT INTO matters(firm,id,inquiry,title,lawyer) VALUES($1,$2,$3,'Prior matter label (internal)','lawyer')",
      [f, m, i],
    );
    await q("INSERT INTO assignments VALUES($1,$2,'lawyer')", [f, m]);
    await q("INSERT INTO practice_settings(firm,data) VALUES($1,$2::jsonb)", [
      f,
      JSON.stringify({
        mode: "firm",
        firmName: "Old private name",
        ptrNo: "SYNTHETIC-v4-secret",
        displayCredentials: false,
      }),
    ]);
    await q(
      "INSERT INTO practice_ledger(firm,matter,id,kind,category,description,centavos,state,payment_method,proof_reference) VALUES($1,$2,$3,'expense','Courier','Old private expense',500,'approved','GCash','PRIVATE-v4-proof')",
      [f, m, fee],
    );
    await q(
      "INSERT INTO practice_research VALUES($1,$2,$3,'Saved v4 source','https://lawphil.net/','Original private note',now())",
      [f, m, study],
    );
    const clientMail = "other@archive.example",
      bytes = "JVBERi0xLjQKJUVPRgo=";
    await q(
      "INSERT INTO releases(firm,matter,id,audience,recipient,body,release_kind,snapshot) VALUES($1,$2,$3,'client',$4,'Approved attachment only.','document',$5::jsonb)",
      [
        f,
        m,
        g,
        clientMail,
        JSON.stringify({
          name: "Selected.pdf",
          mime: "application/pdf",
          summary: "Approved old matter",
          stage: "Approved old stage",
        }),
      ],
    );
    await q(
      "INSERT INTO released_documents VALUES($1,$2,'Selected.pdf','application/pdf',$3,'base64')",
      [f, g, bytes],
    );
    await q(
      "INSERT INTO releases(firm,matter,id,audience,recipient,body,release_kind,snapshot) VALUES($1,$2,$3,'client',$4,'Approved statement only.','statement',$5::jsonb)",
      [
        f,
        m,
        statement,
        clientMail,
        JSON.stringify({
          rows: [
            {
              kind: "expense",
              category: "Courier",
              state: "approved",
              centavos: 500,
              proof_reference: "PRIVATE-v4-proof",
            },
            {
              kind: "fee",
              category: "Secret draft",
              state: "draft",
              centavos: 100,
            },
          ],
        }),
      ],
    );
    await q(
      "INSERT INTO work_items(firm,matter,id,kind,label,source,due,responsible,status,actor) VALUES($1,$2,$3,'deadline','Internal event','Order','2031-01-02','lawyer','confirmed','lawyer')",
      [f, m, work],
    );
    await q(
      "INSERT INTO releases(firm,matter,id,audience,recipient,body,release_kind,snapshot) VALUES($1,$2,$3,'client',$4,'Confirmed milestone','milestone',$5::jsonb)",
      [
        f,
        m,
        deadline,
        clientMail,
        JSON.stringify({ sourceId: work, date: "2031-01-02" }),
      ],
    );
    await pg.exec(await readFile("db/005.sql", "utf8"));
    await pg.exec(await readFile("db/006.sql", "utf8"));
    await pg.exec(await readFile("db/007.sql", "utf8"));
    const role = (actor, email) => ({
        plane: "office",
        firm: f,
        actor,
        email,
        verified: true,
        stepup: true,
        previewClient: actor === "client",
      }),
      l = role("lawyer", "lawyer@example.test"),
      c = role("client", clientMail),
      wrong = role("client", "another@archive.example");
    const trx = (ctx, fn) =>
        transaction({ transaction: (fn) => pg.transaction(fn) }, ctx, fn),
      model = (ctx) => trx(ctx, (db) => officeModel(db, ctx)),
      act = (op, b) => trx(l, (db) => officeAction(db, l, op, b));
    const a = await model(l);
    assert.equal(a.practice.ptr, "SYNTHETIC-v4-secret");
    assert.equal(a.practice.mode, "firm");
    assert.equal(a.practice.credentialsOptIn, false);
    assert.equal(a.ledger[0].label, "Old private expense");
    assert.equal(a.ledger[0].state, "approved");
    assert.equal(a.research[0].id, study);
    assert.equal(a.inquiries[0].particulars.category, "Original category");
    const p = await model(c);
    assert.equal(
      p.shared.find((x) => x.id === g).matterLabel,
      "Approved old matter",
    );
    assert.equal(p.shared.find((x) => x.id === deadline).date, "2031-01-02");
    assert.deepEqual(p.shared.find((x) => x.id === statement).rows, [
      {
        kind: "expense",
        category: "Courier",
        state: "approved",
        centavos: 500,
      },
    ]);
    assert.doesNotMatch(
      JSON.stringify(p),
      /PRIVATE-v4-proof|Secret draft|Original private note|SYNTHETIC-v4-secret/,
    );
    assert.equal(
      (await trx(c, (db) => downloadRelease(db, c, g))).content,
      bytes,
    );
    await assert.rejects(trx(wrong, (db) => downloadRelease(db, wrong, g)));
    await act("finance.pay", { matter: m, id: fee });
    assert.equal((await model(l)).ledger[0].state, "paid");
    await act("release.revoke", { matter: m, id: g });
    await assert.rejects(trx(c, (db) => downloadRelease(db, c, g)));
    const { id } = await act("release.add", {
      matter: m,
      email: clientMail,
      audience: "client",
      kind: "document",
      title: "Another reviewed file",
      body: "Only approved PDF",
      approved: true,
      attachment: {
        name: "Public snapshot.pdf",
        mime: "application/pdf",
        content: bytes,
      },
    });
    assert.equal(
      (await trx(c, (db) => downloadRelease(db, c, id))).content,
      bytes,
    );
    const statement2 = await act("release.add", {
      matter: m,
      email: clientMail,
      audience: "client",
      kind: "fee",
      approved: true,
      includeApprovedRows: true,
      title: "New statement",
      body: "Approved rows only",
    });
    assert.equal(
      (await model(c)).shared.find((x) => x.id === statement2.id).rows[0].state,
      "paid",
    );
  } finally {
    await pg.close();
  }
});
