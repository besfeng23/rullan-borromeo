import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const project = new URL("../", import.meta.url);
const vercel = JSON.parse(readFileSync(new URL("vercel.json", project)));
const ready = {
  VERCEL_ENV: "production",
  CALIBUGAN_STAGE1_RELEASE_ACCEPTED: "true",
  CALIBUGAN_DOCUMENT_GATEWAY_USER_ID: "fixture-id",
  CALIBUGAN_DOCUMENT_GATEWAY_EMAIL: "fixture@example.test",
  CALIBUGAN_DOCUMENT_GATEWAY_PASSWORD: "fixture-password",
};

function check(env, mayBuild) {
  const [beforeBuild, build] = vercel.buildCommand.split(" && ");
  assert.equal(build, "npm run build");
  for (const [command, expected] of [[vercel.ignoreCommand, mayBuild ? 1 : 0], [beforeBuild, mayBuild ? 0 : 1]]) {
    const [node, ...args] = command.split(" ");
    assert.equal(node, "node");
    const result = spawnSync(process.execPath, args, { env, cwd: project, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-password|fixture@example/);
  }
}

test("Vercel skips production until release acceptance and all gateway settings are present", () => {
  check({ VERCEL_ENV: "production" }, false);
  for (const setting of Object.keys(ready).filter((key) => key !== "VERCEL_ENV")) {
    const incomplete = { ...ready };
    delete incomplete[setting];
    check(incomplete, false);
  }
  check({ ...ready, CALIBUGAN_STAGE1_RELEASE_ACCEPTED: "false" }, false);
  check({ ...ready, CALIBUGAN_DOCUMENT_GATEWAY_PASSWORD: " " }, false);
  check(ready, true);
});

test("identified previews and development can build while missing or conflicting hosted targets fail closed", () => {
  check({ VERCEL_ENV: "preview" }, true);
  check({ VERCEL_ENV: "development" }, true);
  check({ VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "production" }, false);
  check({ ...ready, VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "production" }, false);
  check({ ...ready, VERCEL_TARGET_ENV: "preview" }, false);
  check({}, false);
});
