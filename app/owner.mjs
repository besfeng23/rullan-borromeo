import { randomUUID } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { canonicalHost, providerCredit } from "../src/tenant-registry.mjs";
import { one, many, audit } from "./queries.mjs";
import { design } from "./design.mjs";
import { publicPage } from "./views.mjs";
import {
  choice,
  value,
  email,
  uuid,
  token,
  digest,
  requireThat,
} from "./common.mjs";
export async function previewSite(db, ctx, input, fictional = false) {
  requireThat(
    ctx.plane === "provider" && ctx.stepup,
    403,
    "Provider authorization is required.",
  );
  const firm = uuid(input.firm);
  const site = await one(
    db,
    "SELECT f.name,f.slug,r.profile FROM firms f CROSS JOIN provider_current c JOIN provider_revisions r ON r.id=c.revision WHERE f.id=$1",
    [firm],
  );
  requireThat(site, 404, "Firm unavailable.");
  const composition = input.design
    ? design(input.design)
    : (
        await one(
          db,
          "SELECT design FROM site_versions WHERE firm=$1 AND id=$2",
          [firm, uuid(input.revision)],
        )
      )?.design;
  requireThat(composition, 404, "Draft unavailable.");
  return {
    html: publicPage(
      {
        ...site,
        design: composition,
        credit: providerCredit(composition, site.profile),
      },
      fictional ? "sample" : "preview",
    ),
  };
}
export const roles = ["admin", "lawyer", "associate", "coordinator", "finance"];
export async function invite(db, ctx, f, body, initial = false) {
  const allowed = initial ? ["admin"] : roles;
  const assigned = initial ? ["admin"] : body.roles;
  requireThat(
    Array.isArray(assigned) &&
      assigned.length &&
      assigned.every((role) => allowed.includes(role)),
    400,
    "Choose the permitted office roles.",
  );
  const secret = token();
  await db.query(
    "INSERT INTO invitations(firm,digest,email,roles,expires) VALUES($1,$2,$3,$4,now()+interval '48 hours')",
    [f, digest(secret), email(body.email), assigned],
  );
  await audit(db, ctx, initial ? "provider.owner-invited" : "team.invited", f);
  return { invitation: secret, expiresInHours: 48 };
}
export async function ownerModel(db) {
  return {
    firms: await many(
      db,
      "SELECT id,slug,name,status,modules FROM firms ORDER BY name",
    ),
    brand: await one(
      db,
      "SELECT r.profile,r.id FROM provider_revisions r JOIN provider_current c ON c.revision=r.id",
    ),
    brands: await many(
      db,
      "SELECT id,profile FROM provider_revisions ORDER BY id DESC LIMIT 30",
    ),
    domains: await many(
      db,
      "SELECT host,firm,surface,verified_at FROM domains ORDER BY host",
    ),
    versions: await many(
      db,
      "SELECT v.firm,v.id,v.design,v.approved_at,(p.revision=v.id) AS published FROM site_versions v LEFT JOIN published p ON p.firm=v.firm ORDER BY v.created_at DESC LIMIT 100",
    ),
    activity: await many(
      db,
      "SELECT action,created_at FROM audit ORDER BY id DESC LIMIT 12",
    ),
  };
}
export async function ownerAction(db, ctx, op, b, resolve = resolveTxt) {
  requireThat(
    ctx.plane === "provider" && ctx.stepup,
    403,
    "Provider access with two-factor authentication required.",
  );
  if (op === "firm.create") {
    const slug = value(b.slug, 60);
    requireThat(
      /^[a-z][a-z0-9-]*$/.test(slug),
      400,
      "Use a lowercase firm slug.",
    );
    const id = randomUUID();
    await db.query(
      "INSERT INTO firms(id,slug,name,status) VALUES($1,$2,$3,'draft')",
      [id, slug, value(b.name, 110)],
    );
    await audit(db, ctx, "provider.firm-created", id);
    return { id };
  }
  if (op === "brand.publish" || op === "brand.restore") {
    let id = b.revision;
    if (op === "brand.publish") {
      id = (
        await one(
          db,
          "INSERT INTO provider_revisions(profile,actor) VALUES($1,$2) RETURNING id",
          [
            JSON.stringify({ displayName: value(b.displayName, 80) }),
            ctx.actor,
          ],
        )
      ).id;
    }
    const x = await one(db, "SELECT id FROM provider_revisions WHERE id=$1", [
      id,
    ]);
    requireThat(x, 404, "Brand revision unavailable.");
    await db.query("UPDATE provider_current SET revision=$1 WHERE singleton", [
      id,
    ]);
    await audit(db, ctx, "provider." + op, id);
    return { revision: id };
  }
  const f = uuid(b.firm);
  requireThat(
    await one(db, "SELECT id FROM firms WHERE id=$1 FOR UPDATE", [f]),
    404,
    "Firm unavailable.",
  );
  if (op === "owner.invite") return invite(db, ctx, f, b, true);
  if (op === "firm.status")
    await db.query("UPDATE firms SET status=$2 WHERE id=$1", [
      f,
      choice(b.status, ["draft", "active", "suspended"]),
    ]);
  else if (op === "firm.google")
    await db.query("UPDATE firms SET modules=$2 WHERE id=$1", [
      f,
      JSON.stringify({ google: b.enabled === true }),
    ]);
  else if (op === "site.save") {
    const id = randomUUID();
    await db.query(
      "INSERT INTO site_versions(firm,id,design) VALUES($1,$2,$3)",
      [f, id, JSON.stringify(design(b.design))],
    );
    await audit(db, ctx, "provider.site-saved", id);
    return { id };
  } else if (op === "site.approve") {
    const rec = await one(
      db,
      "UPDATE site_versions SET approved_at=now(),approved_by=$3,source=$4 WHERE firm=$1 AND id=$2 AND approved_at IS NULL RETURNING id",
      [f, uuid(b.revision), ctx.actor, value(b.source, 400)],
    );
    requireThat(rec, 409, "Select an unapproved firm revision.");
  } else if (op === "site.publish") {
    const rev = uuid(b.revision);
    requireThat(
      await one(
        db,
        "SELECT id FROM site_versions WHERE firm=$1 AND id=$2 AND approved_at IS NOT NULL",
        [f, rev],
      ),
      409,
      "Approve this firm revision before publishing.",
    );
    await db.query(
      "INSERT INTO published(firm,revision) VALUES($1,$2) ON CONFLICT(firm) DO UPDATE SET revision=excluded.revision",
      [f, rev],
    );
  } else if (op === "domain.add") {
    let host;
    try {
      host = canonicalHost(b.host);
    } catch {
      requireThat(false, 400, "Enter a valid hostname.");
    }
    const challenge = token();
    await db.query(
      "INSERT INTO domains(host,firm,surface,challenge) VALUES($1,$2,$3,$4)",
      [host, f, choice(b.surface, ["workspace", "website"]), challenge],
    );
    await audit(db, ctx, "provider.domain-added", host);
    return { dnsName: "_legal-platform." + host, txt: challenge };
  } else if (op === "domain.verify") {
    const d = await one(
      db,
      "SELECT host,challenge FROM domains WHERE host=$1 AND firm=$2",
      [b.host, f],
    );
    requireThat(d, 404, "Domain unavailable.");
    let txt = [];
    try {
      txt = await resolve("_legal-platform." + d.host);
    } catch {}
    requireThat(
      txt.some((parts) => parts.join("") === d.challenge),
      409,
      "The DNS verification record has not been found.",
    );
    await db.query("UPDATE domains SET verified_at=now() WHERE host=$1", [
      d.host,
    ]);
  } else if (!["firm.status", "firm.google"].includes(op)) {
    requireThat(false, 404, "Unknown owner action.");
  }
  await audit(db, ctx, "provider." + op, b.revision || f);
  return { ok: true };
}
