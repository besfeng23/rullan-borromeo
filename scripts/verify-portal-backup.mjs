import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { PGlite } from "@electric-sql/pglite";
import { openRecoveryCopy, validateRecoverySnapshot, RECOVERY_COLUMNS } from "../preview/portal-backup.js";

// This program has no provider URL, credentials, hosted import or network path.
// Its database exists only in memory and is closed on every success/failure.
const migrations = [
  "calibugan_portal_schema.sql", "calibugan_portal_enrollment_gate.sql",
  "calibugan_persistent_office_and_release_gate.sql", "calibugan_intake_recipient_enrollment.sql",
  "calibugan_matter_document_register.sql", "calibugan_authorized_case_search.sql",
  "calibugan_scoped_matter_detail.sql", "calibugan_password_only_account_gate.sql",
  "calibugan_explicit_live_client_access.sql", "calibugan_chunked_private_documents.sql",
  "calibugan_matter_recovery_export.sql",
];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const insist = condition => { if (!condition) throw Error("The isolated restoration comparison failed. No hosted data was changed."); };
export async function createRecoveryDatabase() {
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean NOT NULL DEFAULT false);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated,anon;`);
    for (const migration of migrations) await db.exec(await readFile(new URL("../supabase/" + migration, import.meta.url), "utf8"));
    return db;
  } catch (error) { await db.close(); throw error; }
}

export async function restoreRecoveryInMemory({ snapshot, files }) {
  validateRecoverySnapshot(snapshot);
  insist(files instanceof Map && files.size === snapshot.files.length);
  for (const file of snapshot.files) {
    const bytes = files.get(file.id);
    insist(bytes instanceof Uint8Array && bytes.length === file.bytes && hash(bytes) === file.sha256);
  }
  const db = await createRecoveryDatabase();
  const counts = { ...snapshot.counts };
  try {
    await db.exec(`CREATE SCHEMA recovery_evidence;
      CREATE TABLE recovery_evidence.snapshot(evidence jsonb NOT NULL);
      CREATE TABLE recovery_evidence.release_history(id uuid PRIMARY KEY,evidence jsonb NOT NULL);
      CREATE TABLE recovery_evidence.release_audit(id bigint PRIMARY KEY,evidence jsonb NOT NULL);
      CREATE TABLE recovery_evidence.review_history (
        collection text NOT NULL, position integer NOT NULL, evidence jsonb NOT NULL,
        PRIMARY KEY(collection, position)
      );
      REVOKE ALL ON SCHEMA recovery_evidence FROM PUBLIC,authenticated,anon;
      REVOKE ALL ON ALL TABLES IN SCHEMA recovery_evidence FROM PUBLIC,authenticated,anon;`);
    await db.query("INSERT INTO recovery_evidence.snapshot(evidence) VALUES($1::jsonb)", [JSON.stringify(snapshot)]);
    const placeholders = new Set([snapshot.ownerId, snapshot.case.recipient_id].filter(Boolean));
    for (const userId of placeholders) {
      // These local FK placeholders deliberately have no confirmed email,
      // password or active membership. No real Auth identity is restored.
      await db.query("INSERT INTO auth.users(id) VALUES($1)", [userId]);
      await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name,active,client_access) VALUES($1,$2,$3,'Local recovery placeholder',false,false)",
        [snapshot.scope, userId, userId === snapshot.ownerId ? snapshot.scope === "live" ? "attorney" : "review_operator" : "client"]);
    }
    const tables = { case: "office_cases", work: "office_work", entries: "office_entries", events: "office_events", googleRefs: "office_google_refs" };
    for (const [name, table] of Object.entries(tables)) {
      const columns = RECOVERY_COLUMNS[name].join(","), rows = name === "case" ? [snapshot.case] : snapshot[name];
      for (const row of rows) {
        // Identifiers are fixed source constants; all archive values are bound.
        await db.query(`INSERT INTO calibugan_portal.${table}(${columns}) ${name === "events" ? "OVERRIDING SYSTEM VALUE" : ""}
          SELECT ${columns} FROM jsonb_populate_record(NULL::calibugan_portal.${table},$1::jsonb)`, [JSON.stringify(row)]);
        const result = await db.query(`SELECT to_jsonb(t)=to_jsonb(jsonb_populate_record(NULL::calibugan_portal.${table},$1::jsonb)) AS same
          FROM calibugan_portal.${table} t WHERE id=$2`, [JSON.stringify(row), row.id]);
        insist(result.rows.length === 1 && result.rows[0].same === true);
      }
      insist((await db.query(`SELECT count(*)::int AS count FROM calibugan_portal.${table}`)).rows[0].count === rows.length);
    }
    for (const file of snapshot.files) {
      const bytes = files.get(file.id);
      await db.query(`INSERT INTO calibugan_portal.office_files(id,scope,owner_id,case_id,name,mime,content,created_at,byte_count,content_sha256)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [file.id, file.scope, file.owner_id, file.case_id, file.name, file.mime, file.storage === "inline" ? bytes : null,
          file.created_at, file.storage === "chunks" ? file.bytes : null, file.storage === "chunks" ? file.sha256 : null]);
      if (file.storage === "chunks") {
        // Reconstructed transport containers, not historical upload or scanner
        // evidence. Object-backed originals use the same v1 chunked transport.
        // They remain local, inaccessible to every portal identity.
        await db.query(`INSERT INTO calibugan_portal.document_uploads(id,scope,owner_id,case_id,name,mime,expected_bytes,expected_sha256,state,created_at,expires_at,completed_at,file_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,'complete',$9,$9,$9,$1)`,
          [file.id, file.scope, file.owner_id, file.case_id, file.name, file.mime, file.bytes, file.sha256, file.created_at]);
        for (let index = 0, start = 0; start < bytes.length; index++, start += 1048576)
          await db.query("INSERT INTO calibugan_portal.document_parts(upload_id,part_index,content) VALUES($1,$2,$3)", [file.id, index, bytes.subarray(start, start + 1048576)]);
      }
      const saved = (await db.query(`SELECT f.name,f.mime,coalesce(octet_length(f.content),f.byte_count) AS bytes,
        CASE WHEN f.content IS NOT NULL THEN encode(sha256(f.content),'hex') ELSE
          (SELECT encode(sha256(string_agg(p.content,''::bytea ORDER BY p.part_index)),'hex') FROM calibugan_portal.document_parts p WHERE p.upload_id=f.id) END AS sha256
        FROM calibugan_portal.office_files f WHERE f.id=$1`, [file.id])).rows[0];
      insist(saved?.name === file.name && saved.mime === file.mime && saved.bytes === file.bytes && saved.sha256 === file.sha256);
    }
    insist((await db.query("SELECT count(*)::int AS count FROM calibugan_portal.office_files")).rows[0].count === counts.files);
    for (const release of snapshot.releases)
      await db.query("INSERT INTO recovery_evidence.release_history(id,evidence) VALUES($1,$2::jsonb)", [release.id, JSON.stringify(release)]);
    for (const event of snapshot.releaseAudit)
      await db.query("INSERT INTO recovery_evidence.release_audit(id,evidence) VALUES($1,$2::jsonb)", [event.id, JSON.stringify(event)]);
    // No review, assignment, approval or sharing command is replayed. Verify
    // exact array order and every retained field using an inert evidence table.
    const history = snapshot.reviewHistory;
    if (history) {
      for (const [name, count] of Object.entries(history.counts)) {
        const rows = JSON.stringify(history[name]);
        await db.query(`INSERT INTO recovery_evidence.review_history(collection, position, evidence)
          SELECT $1, ordinal, record FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS rows(record, ordinal)`,
          [name, rows]);
        const check = (await db.query(`SELECT count(*)::int AS n,
          coalesce(jsonb_agg(evidence ORDER BY position),'[]'::jsonb) = $2::jsonb AS same
          FROM recovery_evidence.review_history WHERE collection=$1`, [name, rows])).rows[0];
        insist(check.n === count && check.same === true);
      }
    }
    const inert = (await db.query(`SELECT
      (SELECT count(*)::int FROM recovery_evidence.release_history) AS history,
      (SELECT count(*)::int FROM recovery_evidence.release_audit) AS audit,
      (SELECT count(*)::int FROM calibugan_portal.releases) AS releases,
      (SELECT count(*)::int FROM calibugan_portal.audit_events) AS active_audit,
      (SELECT count(*)::int FROM calibugan_portal.memberships WHERE active OR client_access) AS permissions,
      (SELECT count(*)::int FROM auth.users WHERE email_confirmed_at IS NOT NULL) AS confirmed`)).rows[0];
    insist(inert.history === counts.releases && inert.audit === counts.releaseAudit && inert.releases === 0 && inert.active_audit === 0 && inert.permissions === 0 && inert.confirmed === 0);
    for (const userId of placeholders) await db.transaction(async tx => {
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal1", is_anonymous: false })]);
      await tx.exec("SET LOCAL ROLE authenticated");
      const access = (await tx.query("SELECT public.calibugan_portal_access() AS access, public.calibugan_portal_client($1) AS records,calibugan_portal.can_author($1) AS author", [snapshot.scope])).rows[0];
      insist(access.access.length === 0 && access.records.length === 0 && access.author === false);
    });
    return { verified: true, formatVersion: 1, sourceScope: snapshot.scope, counts, originalHashes: "all matched",
      ...(history ? { reviewHistory: { version: history.version, counts: history.counts, restoredAs: "inert evidence" } } : {}),
      releaseHistory: "preserved as inert evidence", activeReleases: 0, restoredPermissions: 0,
      securityEvidence: "not restored; future hosted use requires a new security check", hostedDataChanged: false };
  } finally { await db.close(); }
}

async function hiddenPassphrase() {
  if (!process.stdin.isTTY) {
    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
    try { for await (const line of lines) { if (line.length > 1024) throw Error("Passphrase too long."); return line; } }
    finally { lines.close(); }
    throw Error("No passphrase was supplied through standard input.");
  }
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stderr.write(chunk, encoding); callback(); } });
  const prompt = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await new Promise((resolve, reject) => {
      prompt.on("SIGINT", () => reject(Error("Verification cancelled.")));
      prompt.question("Recovery passphrase (hidden): ", resolve); muted = true;
    });
  } finally { prompt.close(); process.stderr.write("\n"); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3 || process.argv[2].startsWith("--")) throw Error("Usage: node scripts/verify-portal-backup.mjs /path/to/matter.calibugan-backup");
    const details = await stat(process.argv[2]);
    if (!details.isFile() || details.size > 110 * 1024 * 1024) throw Error("Choose a recovery copy no larger than 110 MiB.");
    const passphrase = await hiddenPassphrase();
    const opened = await openRecoveryCopy({ blob: new Blob([await readFile(process.argv[2])]), passphrase });
    const result = await restoreRecoveryInMemory(opened);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } catch (error) {
    // Database exceptions can contain private row values. Never print their
    // details, query text or stack trace in a recovery verification report.
    const safe = error.code ? "The isolated restoration failed. The source copy and hosted data were not changed." : error.message;
    process.stderr.write((safe || "Recovery verification failed.") + "\n"); process.exitCode = 1;
  }
}
