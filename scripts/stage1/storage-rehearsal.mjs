import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";
import { createDocumentMachineAuth } from "../../app/document-machine-auth.mjs";
import { createPrivateDocumentStore } from "../../app/private-document-store.mjs";
import { documentAction } from "../../app/portal-documents.mjs";
import { createClamdClient, requireFreshDefinitions } from "../../services/document-scanner/src/clamd.mjs";
import { createScannerRepository } from "../../services/document-scanner/src/repository.mjs";
import { scanNext } from "../../services/document-scanner/src/worker.mjs";
import { totp } from "./totp.mjs";

const origin = "http://127.0.0.1:59401";
const syntheticOrigin = "https://isolatedfixture.supabase.co";
const scope = "live";
const sha = data => createHash("sha256").update(data).digest("hex");
let phase = "fresh local stack";

async function run() {
  const [statusFile, migrationFile] = process.argv.slice(2);
  const profile = JSON.parse(await readFile(statusFile, "utf8"));
  assert.equal(profile.API_URL, origin);
  const dbUrl = new URL(profile.DB_URL);
  assert.equal(dbUrl.protocol, "postgresql:");
  assert.equal(dbUrl.host, "127.0.0.1:59402");
  assert.equal(dbUrl.pathname, "/postgres");
  assert.equal(dbUrl.username, "postgres");
  assert.equal(dbUrl.search + dbUrl.hash, "");
  const key = profile.ANON_KEY;
  assert.equal(JSON.parse(Buffer.from(key.split(".")[1], "base64url")).role, "anon");

  const db = new pg.Client({host:"127.0.0.1", port:59402, database:"postgres", user:"postgres",
    password:decodeURIComponent(dbUrl.password), ssl:false, connectionTimeoutMillis:5000});
  await db.connect();
  try {
    // This marker is supplied by the orchestrator inside its freshly created
    // Docker container. Never accept an externally routed database or URL.
    const fresh = await db.query(`SELECT current_setting('calibugan.rehearsal_id',true) AS marker,
      to_regnamespace('calibugan_portal') IS NULL
      AND NOT EXISTS(SELECT FROM auth.users)
      AND NOT EXISTS(SELECT FROM storage.buckets) AS empty`);
    assert.equal(fresh.rows[0].empty, true);
    assert.match(process.env.CALIBUGAN_REHEARSAL_ID || "", /^[0-9a-f]{32}$/);
    assert.equal(fresh.rows[0].marker, process.env.CALIBUGAN_REHEARSAL_ID);
    phase = "candidate schema replay";
    await db.query(await readFile(migrationFile, "utf8"));
    await db.query("NOTIFY pgrst, 'reload schema'");
    const request = async (path, { token, body, method = "POST" }={}) => {
      const response = await fetch(origin + path, {method,
        headers:{apikey:key, ...(token ? {Authorization:"Bearer " + token} : {}), "Content-Type":"application/json"},
        ...(body === undefined ? {} : {body:JSON.stringify(body)}), redirect:"error",
        signal:AbortSignal.timeout(20000)});
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const code = String(data?.code || "");
        throw Object.assign(new Error("Local service request failed"),{status:response.status,
          providerCode:/^[0-9A-Z_]{4,12}$/.test(code) ? code : undefined});
      }
      return data;
    };
    let rpcReady = false;
    for (let i=0; i<35; i++) {
      try { await request("/rest/v1/rpc/calibugan_portal_enrolled", {body:{}}); }
      catch (error) {
        if (error.status===401 && error.providerCode==="42501") { rpcReady=true; break; }
        if (error.status!==404) throw error;
      }
      await wait(250);
    }
    assert.equal(rpcReady,true);

    phase = "real Auth identities";
    const accounts = {};
    for (const name of ["owner","gateway","scanner"]) {
      const email = name + "@example.test", password = randomBytes(32).toString("base64url") + "a1A!";
      const session = await request("/auth/v1/signup", {body:{email,password}});
      assert.ok(session.user.email_confirmed_at && session.access_token);
      accounts[name] = {email,password,id:session.user.id,token:session.access_token};
      if (name==="owner") await db.query("INSERT INTO calibugan_portal.memberships(scope,user_id,role,display_name) VALUES($1,$2,'attorney','Fixture owner')",[scope,session.user.id]);
      else await db.query("INSERT INTO calibugan_portal.document_principals(user_id,kind) VALUES($1,$2)",[session.user.id,name]);
    }
    const rpc = (token, name, args) => request("/rest/v1/rpc/calibugan_portal_" + name, {token,body:args});
    const owner = accounts.owner, caseId = randomUUID(), fileId = randomUUID();
    const caseArgs = {s:scope,op:"case.create",b:{id:caseId,reference:"CI-1",title:"Private storage rehearsal",
      category:"Synthetic",parties:"Fictional participants",summary:"Isolated test record."}};
    await assert.rejects(rpc(owner.token,"office_action",caseArgs),{status:403});
    phase = "staff TOTP";
    const factor = await request("/auth/v1/factors",{token:owner.token,body:{factor_type:"totp",friendly_name:"Rehearsal"}});
    const challenge = await request("/auth/v1/factors/" + factor.id + "/challenge",{token:owner.token,body:{}});
    const verified = await request("/auth/v1/factors/" + factor.id + "/verify",{token:owner.token,
      body:{challenge_id:challenge.id,code:totp(factor.totp.secret)}});
    const ownerRpc = (name,args) => rpc(verified.access_token,name,args);
    await ownerRpc("office_action",caseArgs);
    for (const [expected, stage] of [["pending_conflict","conflict_cleared"],["conflict_cleared","engaged"]]) {
      await ownerRpc("office_action",{s:scope,op:"case.transition",
        b:{caseId,expected,stage,reason:"Synthetic rehearsal approval."}});
    }

    phase = "private Storage upload and quarantine";
    // Keep production hostname validation intact. Translate the single fictitious
    // provider origin into the fixed loopback stack inside this test only.
    const localFetch = async (url, options) => {
      const target = new URL(url);
      assert.equal(target.origin,syntheticOrigin);
      assert.match(target.pathname,/^\/(?:auth\/v1\/token$|rest\/v1\/rpc\/calibugan_portal_[a-z_]+$|storage\/v1\/object\/)/);
      return fetch(origin + target.pathname + target.search,{...options,redirect:"error"});
    };
    const provider = async (url,options) => {
      const response = await localFetch(url,options);
      return {ok:response.ok,status:response.status,data:await response.json().catch(() => null)};
    };
    const cfg = {authUrl:syntheticOrigin,authKey:key};
    const login = actor => createDocumentMachineAuth({...cfg,machineUserId:actor.id,
      machineEmail:actor.email,machinePassword:actor.password},{provider});
    const objectStore = createPrivateDocumentStore(cfg,{auth:login(accounts.gateway),fetchImpl:localFetch,provider});
    const repository = createScannerRepository(cfg,{auth:login(accounts.scanner),fetchImpl:localFetch});
    await db.query("UPDATE calibugan_portal.document_storage_policy SET staging_enabled=true,uploads_enabled=true,activation_evidence_sha256=$1,gate_activated_at=clock_timestamp()",[sha("Disposable local rehearsal")]);
    // One generated RGB pixel, with standard PNG chunks and checksums.
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCCgAAAGkAPEs1jEqAAAAAElFTkSuQmCC","base64");
    const invoke = (op,args) => documentAction(op,{scope,id:fileId,...args},
      {membership:{scope,role:"attorney"},rpc:ownerRpc,objectStore});
    await invoke("office.upload.begin",{caseId,name:"Fixture.png",mime:"image/png",size:bytes.length,sha256:sha(bytes)});
    await invoke("office.upload.part",{index:0,base64:bytes.toString("base64")});
    await invoke("office.upload.complete",{});
    await assert.rejects(invoke("office.file.part",{index:0}),{providerCode:"PDS01"});
    const stored = await db.query(`SELECT f.content IS NULL AS private_only,
      o.sha256, o.scan_state, s.id IS NOT NULL AS actual_storage_object
      FROM calibugan_portal.office_files f JOIN calibugan_portal.document_originals o ON o.file_id=f.id
      JOIN storage.objects s ON s.id=o.object_id AND s.bucket_id=o.bucket AND s.name=o.object_path WHERE f.id=$1`,[fileId]);
    assert.equal(stored.rows.length,1);
    assert.equal(stored.rows[0].private_only,true);
    assert.equal(stored.rows[0].actual_storage_object,true);
    assert.equal(stored.rows[0].sha256,sha(bytes));
    assert.equal((await db.query("SELECT count(*)::int n FROM calibugan_portal.document_parts WHERE upload_id=$1",[fileId])).rows[0].n,0);

    phase = "real ClamD and scanner lease";
    const clamd = createClamdClient({host:"127.0.0.1",port:3310});
    await clamd.checkCapabilities();
    const version = requireFreshDefinitions(await clamd.version());
    assert.equal((await scanNext({repository,clamd}))?.outcome,"clean");
    const read = await invoke("office.file.part",{index:0});
    assert.deepEqual(Buffer.from(read.base64,"base64"),bytes);
    assert.equal(await scanNext({repository,clamd}),null);
    const reports = (await db.query("SELECT count(*)::int n FROM calibugan_portal.document_scan_reports WHERE file_id=$1 AND outcome='clean' AND sha256=$2",[fileId,sha(bytes)])).rows[0];
    assert.equal(reports.n,1);
    console.log(JSON.stringify({passed:true,services:["GoTrue","PostgREST","Storage","PostgreSQL",version.engine],
      definitionsVersion:version.definitionsVersion,assertions:["AAL1 denied","TOTP verified","object uploaded",
        "quarantine denied","no database file bytes","clean scan report","byte-identical download","queue drained"]}));
  } finally { await db.end(); }
}

run().catch(error => {
  console.error(JSON.stringify({passed:false,phase,status:error.status,providerCode:error.providerCode,
    code:typeof error.code==="string" && /^[A-Z_0-9]+$/.test(error.code) ? error.code : undefined}));
  process.exitCode=1;
});
