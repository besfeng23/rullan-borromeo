import { before, after, test, describe } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { researchAction } from "../app/matter-research.mjs";
import { digest } from "../app/common.mjs";

const owner = id(),
  other = id(),
  client = id(),
  matter = id(),
  second = id(),
  theirCase = id(),
  closed = id();
const publicItem = {
  id: id(),
  caseId: matter,
  kind: "authority",
  title: "Synthetic authority",
  url: "https://elibrary.judiciary.gov.ph/thebookshelf/2",
  locator: "Simulated record, paragraph 3",
  body: "This synthetic excerpt requires a prior written notice.",
  confirmed: true,
};
const localItem = {
  ...publicItem,
  id: id(),
  kind: "matter",
  url: "",
  title: "Confidential order",
  body: "Private file marker.",
};
const template = {
  ...publicItem,
  id: id(),
  kind: "template",
  url: "",
  title: "Practice checklist",
  body: "Review {{matter}} with {{reference}}",
};
const migrations = [
  "portal_schema",
  "portal_enrollment_gate",
  "persistent_office_and_release_gate",
  "intake_recipient_enrollment",
  "matter_document_register",
  "authorized_case_search",
  "scoped_matter_detail",
  "password_only_account_gate",
  "explicit_live_client_access",
  "chunked_private_documents",
  "client_onboarding",
  "matter_recovery_export",
  "public_inquiries",
  "required_authenticator",
  "matter_research",
];
const denied = (e) => e.code === "42501",
  conflict = (e) =>
    e.code === "23505" || e.code === "40001" || e.status === 409;
describe(
  "Research • owner-only library, source checks and draft capture",
  { concurrency: false },
  () => {
    let db;
    async function actor(
      user,
      sql,
      values = [],
      aal = "aal2",
      role = "authenticated",
    ) {
      return db.transaction(async (tx) => {
        await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: user, aal, role }),
        ]);
        await tx.exec("SET LOCAL ROLE " + role);
        return (await tx.query(sql, values)).rows[0]?.result;
      });
    }
    const run = (
      op,
      b,
      user = owner,
      scope = "live",
      aal = "aal2",
      role = "authenticated",
    ) =>
      actor(
        user,
        "SELECT public.calibugan_portal_research($1,$2,$3::jsonb) AS result",
        [scope, op, JSON.stringify(b)],
        aal,
        role,
      );
    const service = (action, payload, extra = {}) =>
      researchAction(action, payload, {
        scope: "live",
        rpc: (name, { s, op, b }) => {
          assert.equal(name, "research");
          return run(op, b, owner, s);
        },
        ...extra,
      });
    before(async () => {
      db = new PGlite();
      await db.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,email_confirmed_at timestamptz, deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      CREATE TABLE auth.mfa_factors(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),factor_type text,status text);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;`);
      for (const name of migrations)
        await db.exec(
          await readFile("supabase/calibugan_" + name + ".sql", "utf8"),
        );
      for (const user of [owner, other, client]) {
        await db.query(
          "insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",
          [user, user + "@example.test"],
        );
        await db.query(
          "insert into auth.mfa_factors values($1,$2,'totp','verified')",
          [id(), user],
        );
        await db.query(
          "insert into calibugan_portal.memberships(scope,user_id,role,display_name) values('live',$1,$2,'Synthetic')",
          [user, user === client ? "client" : "attorney"],
        );
      }
      for (const target of [matter, second, theirCase, closed]) {
        await db.query(
          "insert into calibugan_portal.office_cases(id,scope,owner_id,file_ref,title,category,parties,summary,stage) values($1,'live',$2,$3,'Synthetic','Other','Party A','Sample',$4)",
          [
            target,
            target === theirCase ? other : owner,
            target,
            target === closed ? "closed" : "engaged",
          ],
        );
      }
    });
    after(async () => {
      await db?.close();
    });
    test("no new client, anonymous, stale factor, scope, cross-owner or direct table access", async () => {
      for (const user of [other, client])
        await assert.rejects(run("list", { caseId: matter }, user), denied);
      await assert.rejects(
        run("list", { caseId: matter }, owner, "review"),
        denied,
      );
      await assert.rejects(
        run("list", { caseId: matter }, owner, "live", "aal1"),
        denied,
      );
      await assert.rejects(
        run("list", { caseId: matter }, owner, "live", "aal2", "anon"),
        denied,
      );
      await assert.rejects(
        run("add", { ...localItem, caseId: closed }),
        denied,
      );
      await assert.rejects(
        run("add", { ...localItem, confirmed: "true" }),
        denied,
      );
      await assert.rejects(
        actor(owner, "SELECT * FROM calibugan_portal.research_items"),
        denied,
      );
      await assert.rejects(
        actor(owner, "DELETE FROM calibugan_portal.research_requests"),
        denied,
      );
      await db.query(
        "UPDATE auth.mfa_factors SET status='unverified' WHERE user_id=$1",
        [owner],
      );
      await assert.rejects(run("list", { caseId: matter }), denied);
      await db.query(
        "UPDATE auth.mfa_factors SET status='verified' WHERE user_id=$1",
        [owner],
      );
    });
    test("immutable approvals, bounded official links and local isolation", async () => {
      for (const item of [localItem, publicItem, template]) {
        assert.deepEqual(await service("add", item), { id: item.id });
        assert.deepEqual(await service("add", item), { id: item.id });
        await assert.rejects(
          run("add", { ...item, body: "Changed content." }),
          conflict,
        );
      }
      const local = await service("list", { caseId: matter }),
        away = await run("list", { caseId: second });
      assert.equal(local.items.length, 3);
      assert.equal(away.items.length, 2);
      assert.equal(
        away.items.some((i) => i.kind === "matter"),
        false,
      );
      assert.deepEqual(await run("list", { caseId: theirCase }, other), {
        items: [],
      });
      assert.equal(
        local.items.every((x) => !x.assist),
        true,
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM calibugan_portal.office_events WHERE event='research.approved'",
          )
        ).rows[0].n,
        3,
      );
      for (const url of [
        "https://elibrary.judiciary.gov.ph.attacker.test/b",
        "https://user@sc.judiciary.gov.ph/order",
        "https://sc.judiciary.gov.ph/@bad",
        "javascript:alert(1)",
      ]) {
        await assert.rejects(
          service("add", { ...publicItem, id: id(), url }),
          (e) => e.status === 400,
        );
        await assert.rejects(
          run("add", { ...publicItem, id: id(), url }),
          (e) => e.code === "23514",
        );
      }
    });
    test("direct research RPC calls cannot forge an official quotation or cite an unverified historical lookalike", async () => {
      const forged = {
        ...publicItem,
        id: id(),
        title: "Rule 13-A · A.M. No. 19-10-20-SC",
        url: "https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/11/99055",
        locator:
          "Philippines · sec. 1 · edition 2024-11-26 · text 3d246a902ec2bf9baea910f8820bfa6eba5ac69e58159792065a7b5762a03bbe",
      };
      await assert.rejects(
        actor(
          owner,
          "SELECT calibugan_portal.research_check_text(NULL,NULL,NULL,NULL,NULL,NULL) AS result",
        ),
        denied,
      );
      for (const candidate of [
        forged,
        { ...forged, sectionText: forged.body },
        { ...forged, url: publicItem.url },
        { ...forged, locator: "Manual only" },
      ]) {
        await assert.rejects(run("add", candidate), (e) => e.code === "22023");
      }
      // Stand in for a row written before section checks were introduced.
      await db.query(
        "INSERT INTO calibugan_portal.research_items(id,scope,owner_id,origin_case,kind,title,locator,url,body) VALUES ($1,'live',$2,$3,'authority',$4,$5,$6,$7)",
        [
          forged.id,
          owner,
          matter,
          forged.title,
          forged.locator,
          forged.url,
          forged.body,
        ],
      );
      assert.ok(
        (await run("list", { caseId: matter })).items.some(
          (item) => item.id === forged.id,
        ),
      );
      const draft = {
        caseId: matter,
        id: id(),
        title: "Unverified",
        body: "Review.",
        confirmed: true,
        sources: [forged.id],
      };
      for (const sections of [undefined, { [forged.id]: forged.body }]) {
        await assert.rejects(
          run("draft", { ...draft, sectionTexts: sections }),
          (e) => e.code === "22023",
        );
      }
      await run("retire", forged);
    });
    test("an editable cited draft receives immutable, authoritative footnotes and cannot publish", async () => {
      const draft = {
        id: id(),
        caseId: matter,
        title: "Analysis",
        body: "Check service.",
        sources: [publicItem.id, localItem.id, template.id],
        confirmed: true,
      };
      await assert.rejects(
        service("draft", { ...draft, caseId: second }),
        conflict,
      );
      await assert.rejects(
        run("draft", { ...draft, sources: [publicItem.id, publicItem.id] }),
        conflict,
      );
      await service("draft", draft);
      await service("draft", draft);
      const rows = (
        await db.query("SELECT * FROM calibugan_portal.office_entries")
      ).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].kind, "draft");
      for (const s of [
        publicItem.body,
        localItem.body,
        template.id,
        publicItem.locator,
        publicItem.url,
      ])
        assert.ok(rows[0].body.includes(s));
      assert.equal(
        (await db.query("SELECT * FROM calibugan_portal.releases")).rows.length,
        0,
      );
      await run("retire", localItem);
      await run("retire", localItem);
      await assert.rejects(service("draft", { ...draft, id: id() }), conflict);
      await assert.rejects(
        run("draft", { ...draft, id: id() }),
        (e) => e.code === "40001",
      );
      await assert.rejects(service("add", localItem), conflict);
      assert.equal((await service("list", { caseId: matter })).items.length, 2);
    });
    test("counsel confirms a proposition for one selected authority and revisions keep the original in its own matter", async () => {
      const claim = {
        id: publicItem.id,
        proposition: "Check the synthetic notice condition.",
        confirmed: true,
      };
      const draft = {
        caseId: matter,
        id: id(),
        title: "Synthetic issue",
        body: "Inspect the full text.",
        sources: [publicItem.id],
        claims: [claim],
        confirmed: true,
      };
      for (const bad of [
        { ...claim, id: template.id },
        { ...claim, confirmed: false },
        { ...claim, proposition: "Missing\nline" },
      ]) {
        await assert.rejects(
          service("draft", { ...draft, claims: [bad] }),
          (e) => e.status === 400,
        );
      }
      await assert.rejects(
        run("draft", {
          ...draft,
          support: { [template.id]: "Unattached proposition" },
        }),
        (e) => e.code === "22023",
      );
      await service("draft", draft);
      const revision = {
        ...draft,
        id: id(),
        body: "Determine current applicability.",
        claims: [],
        parent: draft.id,
      };
      await assert.rejects(
        service("draft", { ...revision, caseId: second }),
        (e) => e.code === "40001",
      );
      await service("draft", revision);
      const saved = async (key) =>
        (
          await db.query(
            "select body from calibugan_portal.office_entries where id=$1",
            [key],
          )
        ).rows[0].body;
      assert.equal(
        await saved(draft.id),
        draft.body + citationAppendix([publicItem], draft.claims),
      );
      assert.equal(
        await saved(revision.id),
        revision.body +
          citationAppendix([publicItem]) +
          "\n\nRevision of draft " +
          draft.id,
      );
    });
    test("external review is off by default, only exact public excerpts leave, invented text is discarded, reservations cannot replay", async () => {
      let calls = 0,
        quote = "prior written notice";
      const env = {
        CALIBUGAN_GEMINI_API_KEY: "fixture-only",
        CALIBUGAN_GEMINI_MODEL: "gemini-synthetic",
        CALIBUGAN_RESEARCH_GEMINI: "live",
        CALIBUGAN_PUBLIC_EXCERPTS:
          publicItem.id + "/" + digest(publicItem.body),
      };
      const send = async (url, options) => {
        calls++;
        assert.equal(
          url,
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-synthetic:generateContent",
        );
        assert.equal(options.redirect, "error");
        assert.equal(
          JSON.parse(options.body).contents[0].parts[0].text,
          publicItem.body,
        );
        for (const s of [
          matter,
          publicItem.id,
          localItem.body,
          template.body,
          publicItem.title,
          publicItem.url,
          "Injected private instructions",
        ])
          assert.equal(options.body.includes(s), false);
        return Response.json({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  { text: JSON.stringify({ quote, focus: "condition" }) },
                ],
              },
            },
          ],
        });
      };
      const payload = {
        caseId: matter,
        id: publicItem.id,
        requestId: id(),
        confirmed: true,
        body: "Injected private instructions",
      };
      await assert.rejects(
        service("assist", payload, { send }),
        (e) => e.status === 403,
      );
      await assert.rejects(
        service("assist", { ...payload, confirmed: false }, { send, env }),
        (e) => e.status === 403,
      );
      await assert.rejects(
        service("assist", { ...payload, id: template.id }, { send, env }),
        (e) => e.status === 403,
      );
      await assert.rejects(
        service("assist", payload, {
          send,
          env: { ...env, CALIBUGAN_PUBLIC_EXCERPTS: publicItem.id + "/bad" },
        }),
        (e) => e.status === 403,
      );
      assert.equal(calls, 0);
      assert.deepEqual(await service("assist", payload, { send, env }), {
        id: publicItem.id,
        quote,
        focus: "condition",
      });
      await assert.rejects(service("assist", payload, { send, env }), conflict);
      assert.equal(calls, 1);
      quote = "A completely invented quotation";
      await assert.rejects(
        service("assist", { ...payload, requestId: id() }, { send, env }),
        (e) => e.status === 502,
      );
      for (let i = 0; i < 4; i++)
        await run("reserve", { ...payload, requestId: id() });
      await assert.rejects(
        service("assist", { ...payload, requestId: id() }, { send, env }),
        (e) => e.code === "22023",
      );
      assert.equal(calls, 2);
    });
  },
);

import { createReviewFixture } from "../scripts/review-fixture.mjs";
import {
  citationAppendix,
  searchCollection,
} from "../preview/portal-research.js";
async function checkOrderCitation(scope) {
  const f = await createReviewFixture({ scope });
  try {
    const { as, caseId, owner, fileId, passage, fileHash, workId } = f;
    const review = (action, b) =>
      as(owner, "SELECT public.calibugan_portal_review($1,$2,$3)", [
        scope,
        action,
        b,
      ]);
    const research = (action, b) =>
      researchAction(action, b, {
        scope,
        rpc: (_, args) =>
          as(owner, "SELECT public.calibugan_portal_research($1,$2,$3)", [
            scope,
            args.op,
            args.b,
          ]),
      });
    const frame = await review("detail", { caseId });
    const changeId = id();
    const proposal = {
      frame: frame.frame,
      requestId: changeId,
      caseId,
      workId,
      fileId,
      fileHash,
      confirmed: true,
      locator: "Page 1",
      passage,
      summary: "A reset hearing.",
      newDate: "2027-01-28",
      impacts: [],
    };
    await review("propose", proposal);
    assert.deepEqual(await research("list", { caseId }), { items: [] });
    await review("decide", {
      requestId: id(),
      caseId,
      changeId,
      decision: "approve",
      confirmed: true,
      version: 1,
      summary: proposal.summary,
      newDate: proposal.newDate,
      reason: "Checked the order.",
      assignee: owner,
      task: "Check availability.",
    });
    const items = (await research("list", { caseId })).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].body, passage);
    assert.equal(items[0].id, "order:" + changeId);
    assert.deepEqual(searchCollection(items, "hearing RTC-2025"), items);
    assert.deepEqual(searchCollection(items, "hearing unrelated"), []);
    const d = {
      id: id(),
      caseId,
      title: "Revised draft",
      body: "Check witness availability.",
      confirmed: true,
      sources: [items[0].id],
      frame: (await review("detail", { caseId })).frame,
    };
    // This original is legacy-readable but has never received a clean scan.
    // Neither an assisted live write nor a review write citing it may pass.
    await assert.rejects(
      as(owner, "SELECT public.calibugan_portal_research($1,'draft',$2)", [
        scope,
        { ...d, requireScan: true },
      ]),
      (e) =>
        scope === "live"
          ? denied(e)
          : e.code === "40001" && /Current scan/.test(e.message),
    );
    assert.equal(
      (await review("detail", { caseId })).detail.entries.some(
        (row) => row.id === d.id,
      ),
      false,
    );
    await research("draft", d);
    await assert.rejects(
      research("draft", { ...d, id: id() }),
      (e) => e.code === "40001",
    );
    const written = (await review("detail", { caseId })).detail.entries.find(
      (row) => row.id === d.id,
    );
    assert.equal(written.body, d.body + citationAppendix(items));
    const linked = async () =>
      (await review("detail", { caseId })).links.some(
        (link) =>
          link.id === d.id && link.type === "draft" && link.workId === workId,
      );
    assert.equal(await linked(), true);
    await review("unlink", {
      requestId: id(),
      caseId,
      confirmed: true,
      type: "draft",
      target: d.id,
      workId,
    });
    await research("draft", d);
    assert.equal(
      await linked(),
      false,
      "exact replay must preserve later attorney unlink",
    );
    await f.pg.query(
      "UPDATE calibugan_portal.matter_changes SET file_hash=repeat('0',64) WHERE id=$1",
      [changeId],
    );
    assert.deepEqual(await research("list", { caseId }), { items: [] });
    await assert.rejects(research("draft", { ...d, id: id() }), conflict);
  } finally {
    await f.pg.close();
  }
}
test("approved passages retain server/editor parity and assisted saves stay outside live matters", () =>
  checkOrderCitation("live"));
test("review scope rejects assisted saves with legacy-only evidence while allowing ordinary counsel drafts", () =>
  checkOrderCitation("review"));

import { preparationOutline } from "../preview/portal-research.js";
test("preparation notes separate proposed dates, completed work, unrelated matters and missing coverage", () => {
  const current = {
    id: matter,
    file_ref: "SYN-1",
    title: "Synthetic file",
    summary: "Check the evidence.",
  };
  const work = [
    {
      case_id: matter,
      state: "proposed",
      due: "2027-02-12",
      label: "Verify meeting",
      source: "Order 4",
    },
    {
      case_id: matter,
      state: "confirmed",
      due: "2027-01-10",
      label: "Appear",
      source: "Order 2",
    },
    {
      case_id: second,
      state: "confirmed",
      due: "2027-01-11",
      label: "Other private work",
      source: "Other order",
    },
    {
      case_id: matter,
      state: "done",
      label: "Completed item",
      source: "Closed",
    },
  ];
  const text = preparationOutline(current, { work, work_count: 7 });
  assert.match(text, /Partial register/);
  assert.match(text, /Proposed, verify · 2027-02-12/);
  assert.ok(text.indexOf("Order 2") < text.indexOf("Order 4"));
  assert.doesNotMatch(text, /Completed item|Other private/);
});
