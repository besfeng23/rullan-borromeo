import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";

test("discovery invitation generator resolves cryptographic bytes under a restricted function search_path", async () => {
  const body = await readFile(new URL("../supabase/calibugan_discovery_invite_crypto_fix.sql", import.meta.url), "utf8");
  assert.match(body, /SECURITY DEFINER/);
  assert.match(body, /SET search_path=pg_catalog,calibugan_portal,pg_temp/);
  assert.match(body, /extensions\\.gen_random_bytes\\(32\\)/);
  assert.doesNotMatch(body, /(?<!\\.)gen_random_bytes\\(32\\)/);
  assert.match(body, /calibugan_portal\\.can_author\\(s\\)/);
  assert.match(body, /auth\\.uid\\(\\)/);
  assert.match(body, /token_hash/);
  assert.match(body, /invite\\.created/);
});
