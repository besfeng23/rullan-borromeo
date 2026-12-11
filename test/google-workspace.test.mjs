import assert from "node:assert/strict";
import test from "node:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  googleWorkspaceRequest,
  workspaceConfig,
  workspaceIdentity,
  workspaceOverview,
  workspaceWrite,
} from "../app/google-workspace.mjs";

const env = {
  GOOGLE_WORKSPACE_ORIGIN: "https://office.fictional.example",
  GOOGLE_WORKSPACE_CLIENT_ID: "fictional.apps.googleusercontent.com",
  GOOGLE_WORKSPACE_CLIENT_SECRET: "fictional-private-config-not-for-production",
  GOOGLE_WORKSPACE_SESSION_KEY: "7f".repeat(32),
  GOOGLE_WORKSPACE_DOMAIN: "fictional.example",
  GOOGLE_WORKSPACE_ALLOWED_EMAILS: "attorney@fictional.example",
  GOOGLE_WORKSPACE_SHARED_FOLDER_ID: "FictionalSharedFolder12",
  GOOGLE_WORKSPACE_OFFICE_CALENDAR_ID: "booking@group.calendar.google.com",
  GOOGLE_WORKSPACE_ENABLE_DRAFTS: "true",
};
const origin = env.GOOGLE_WORKSPACE_ORIGIN;
const c = workspaceConfig(env),
  base = "/api/google-workspace";
const current = Math.floor(Date.now() / 1000);
const invite = (nonce, extra = {}) => ({
  iss: "https://accounts.google.com",
  aud: c.clientId,
  sub: "test-signer",
  email: "attorney@fictional.example",
  email_verified: true,
  hd: c.domain,
  nonce,
  iat: current,
  exp: current + 480,
  ...extra,
});
const call = async (
  op,
  {
    method = "GET",
    headers = {},
    body,
    fetcher = () => {
      throw Error("Unexpected external call");
    },
    config = env,
  } = {},
) => {
  const response = {
    statusCode: 200,
    headers: {},
    text: "",
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(body = "") {
      this.text = body;
    },
  };
  await googleWorkspaceRequest(
    { url: base + op, method, headers, body },
    response,
    { env: config, fetcher },
  );
  return response;
};
const getCookie = (set) => set.split(";")[0];
const data = (v) =>
  new Response(JSON.stringify(v), {
    headers: { "Content-Type": "application/json" },
  });
const token = "test-fake-token-abcdefghijklmnopqrstuvwxyz";
const prefix = "https://www.googleapis.com/auth/";

test("Workspace is off by default and requires verified Google identity with the exact domain and invited account", async () => {
  assert.equal(workspaceConfig({}), null);
  assert.equal(
    workspaceConfig({
      ...env,
      GOOGLE_WORKSPACE_ALLOWED_EMAILS: "someone@gmail.com",
    }),
    null,
  );
  assert.equal(
    workspaceIdentity(c, invite("private-nonce"), "private-nonce"),
    true,
  );
  for (const change of [
    { hd: "other.example" },
    { email: "not-invited@fictional.example" },
    { email_verified: false },
    { aud: "some-other-client" },
    { exp: current - 1 },
    { nonce: "wrong" },
  ]) {
    assert.equal(
      workspaceIdentity(c, invite("private-nonce", change), "private-nonce"),
      false,
    );
  }
  const r = await call("?op=overview", { config: {} });
  assert.deepEqual(JSON.parse(r.text), { state: "not_configured" });
  assert.match(r.headers["Cache-Control"], /no-store/);
  assert.equal(
    (
      await call("?op=disconnect", {
        method: "POST",
        headers: { origin: "https://other.example" },
      })
    ).statusCode,
    403,
  );
});

test("OAuth state, PKCE and Google signature produce a private session and reject an invalid callback", async () => {
  const start = await call("?op=connect&purpose=drive&surface=reference");
  assert.match(start.headers["Set-Cookie"], /Secure; HttpOnly; SameSite=Lax/);
  const u = new URL(start.headers.Location),
    query = u.searchParams;
  assert.equal(u.origin, "https://accounts.google.com");
  assert.equal(query.get("hd"), c.domain);
  assert.equal(query.get("code_challenge_method"), "S256");
  const cookie = getCookie(start.headers["Set-Cookie"]);
  const wrong = await call("?op=callback&code=code&state=wrong", {
    headers: { cookie },
  });
  assert.match(wrong.headers.Location, /not-connected/);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const derive = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const toSign =
    derive({ alg: "RS256", kid: "fictional-kid" }) +
    "." +
    derive(invite(query.get("nonce")));
  const jwt =
    toSign +
    "." +
    sign("sha256", Buffer.from(toSign), privateKey).toString("base64url");
  const fake = async (url, request) => {
    if (url === "https://oauth2.googleapis.com/token") {
      assert.equal(request.redirect, "error");
      assert.equal(
        createHash("sha256")
          .update(request.body.get("code_verifier"))
          .digest("base64url"),
        query.get("code_challenge"),
      );
      return data({
        token_type: "Bearer",
        id_token: jwt,
        access_token: token,
        expires_in: 3600,
        scope: [prefix + "drive.metadata.readonly", prefix + "gmail.metadata", prefix + "gmail.compose"].join(" "),
      });
    }
    assert.equal(url, "https://www.googleapis.com/oauth2/v3/certs");
    return data({
      keys: [
        {
          ...publicKey.export({ format: "jwk" }),
          kid: "fictional-kid",
          alg: "RS256",
          use: "sig",
        },
      ],
    });
  };
  const callback = await call(
    "?op=callback&code=code&state=" + query.get("state"),
    { headers: { cookie }, fetcher: fake },
  );
  assert.equal(callback.headers.Location, origin + "/?workspace=reference&googleService=drive#workspace");
  const session = getCookie(callback.headers["Set-Cookie"][1]);
  assert.doesNotMatch(session, new RegExp(token));
  const overview = await call("?op=overview", {
    headers: { cookie: session },
    fetcher: async (url, req) => {
      assert.equal(req.headers.Authorization, "Bearer " + token);
      assert.match(url, /drive\/v3\/files/);
      return data({ files: [] });
    },
  });
  const d = JSON.parse(overview.text);
  assert.equal(d.state, "connected");
  assert.equal(d.calendar.status, "permission_missing");
  assert.equal(d.inbox.status, "permission_missing");
  assert.deepEqual(d.actions, []);
  assert.equal(d.expiresAt > current, true);
  const linked = await call("?op=status", {
    headers: {cookie:session},
    fetcher:async (url, request) => {
      assert.equal(url,"https://openidconnect.googleapis.com/v1/userinfo");
      assert.equal(request.headers.Authorization,"Bearer " + token);
      return data({sub:"test-signer", email:"private@example.test"});
    },
  });
  for (const upstream of [new Response(null, {status:401}), data({sub:"another-identity"})]) {
    const stale = await call("?op=status", {headers:{cookie:session}, fetcher:async () => upstream});
    assert.equal(JSON.parse(stale.text).state, "session_expired");
    assert.match(stale.headers["Set-Cookie"], /Max-Age=0/);
  }
  assert.equal(JSON.parse(linked.text).state,"connected");
  assert.doesNotMatch(linked.text, /@|Bearer|subjects/);
  const ledger = await call("?op=ledger", { headers: {cookie:session} });
  assert.deepEqual(JSON.parse(ledger.text), {state:"awaiting_firm_artifact"});
  const next = await call("?op=connect&purpose=inbox&surface=reference", { headers:{cookie:session} });
  assert.deepEqual(new URL(next.headers.Location).searchParams.get("scope").split(" "), ["openid","email",prefix+"drive.metadata.readonly",prefix+"gmail.metadata"]);
  const revoked = await call("?op=overview", { headers:{cookie:session}, fetcher:async () => new Response(null,{status:401}) });
  assert.equal(JSON.parse(revoked.text).state, "session_expired");
  assert.match(revoked.headers["Set-Cookie"], /Max-Age=0/);

  assert.doesNotMatch(overview.text, new RegExp(token));
  assert.equal(
    (
      await call("?op=write", {
        method: "POST",
        headers: { cookie: session, origin: "https://other.example" },
        body: { kind: "draft" },
      })
    ).statusCode,
    403,
  );
});

test("Office feed reads Drive, Calendar and Gmail metadata only and constrains returned destinations", async () => {
  const found = [];
  const r = await workspaceOverview(
    async (url, req) => {
      const u = new URL(url);
      found.push(u);
      assert.equal(req.method, undefined);
      if (
        u.hostname === "www.googleapis.com" &&
        u.pathname.startsWith("/drive/")
      )
        return data({
          files: [
            {
              id: "FictionalDocId123456",
              name: "Estate register",
              driveId: "shared",
              webViewLink:
                "https://docs.google.com/document/d/FictionalDocId123456/edit",
            },
            {
              id: "FictionalDocId654321",
              name: "Untrusted card",
              webViewLink: "https://bad.example/path",
            },
          ],
        });
      if (u.pathname.startsWith("/calendar/"))
        return data({
          items: [
            {
              summary: "Conference",
              start: { dateTime: "2031-01-01T10:00:00+08:00" },
              htmlLink: "https://bad.example/",
            },
          ],
        });
      if (
        u.hostname === "gmail.googleapis.com" &&
        u.pathname.endsWith("/messages")
      ) {
        assert.equal(u.searchParams.has("q"), false);
        return data({ messages: [{ id: "test1" }] });
      }
      assert.equal(u.searchParams.get("format"), "metadata");
      return data({
        threadId: "thread1",
        payload: {
          headers: [{ name: "Subject", value: "Inquiry" }],
          body: { data: "must never be returned" },
        },
      });
    },
    {
      email: "attorney@fictional.example",
      token,
      scopes: [
        "drive.metadata.readonly",
        "calendar.events.readonly",
        "gmail.metadata",
      ].map((x) => prefix + x),
    },
  );
  assert.equal(r.drive.items[0].sharedDrive, true);
  assert.equal(
    r.calendar.items[0].url,
    "https://calendar.google.com/calendar/u/0/r",
  );
  assert.equal(r.inbox.items[0].subject, "Inquiry");
  assert.doesNotMatch(JSON.stringify(r), /must never be returned|bad\.example/);
  assert.ok(
    found.some(
      (u) => u.searchParams.get("includeItemsFromAllDrives") === "true",
    ),
  );
});
test("Writes create native files in the configured folder, private events without invitees and unsent drafts only", async () => {
  const user = {
    token,
    scopes: ["drive.file", "calendar.events", "gmail.compose"].map(
      (x) => prefix + x,
    ),
  };
  const request = "a".repeat(32);
  const getBody = (opt) => JSON.parse(opt.body);
  const docs = await workspaceWrite(
    async (url, opt) => {
      if (!opt.method) return data({ files: [] });
      assert.match(url, /drive\/v3\/files/);
      assert.deepEqual(getBody(opt).parents, [
        env.GOOGLE_WORKSPACE_SHARED_FOLDER_ID,
      ]);
      return data({ id: "FictionalCreatedDoc" });
    },
    c,
    user,
    "document",
    { title: "Intake log", format: "sheets", request },
  );
  assert.match(docs.url, /docs.google.com\/spreadsheets/);
  const date = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
  await workspaceWrite(
    async (url, opt) => {
      assert.match(url, /sendUpdates=none/);
      const b = getBody(opt);
      assert.equal(b.visibility, "private");
      assert.equal(b.attendees, undefined);
      assert.equal(b.start.timeZone, "Asia/Manila");
      return data({ id: "fake" });
    },
    c,
    user,
    "event",
    {
      title: "Office review",
      start: date + "T10:00",
      end: date + "T10:30",
      request,
    },
  );
  const draft = await workspaceWrite(
    async (url, opt) => {
      assert.match(url, /\/drafts$/);
      assert.doesNotMatch(url, /send/);
      const message = Buffer.from(
        getBody(opt).message.raw,
        "base64url",
      ).toString();
      assert.match(message, /^To: client@fictional.example/);
      return data({ id: "draft" });
    },
    c,
    user,
    "draft",
    {
      to: "client@fictional.example",
      subject: "Consultation",
      body: "Fictional text only",
      request,
    },
  );
  assert.equal(draft.state, "draft_saved");
});

test("ordinary sign-in asks only for identity, and every service permission requires an explicit action", async () => {
  const permissions = async query => {
    const response = await call("?op=connect" + query);
    assert.equal(response.statusCode, 303);
    return new URL(response.headers.Location).searchParams.get("scope").split(" ");
  };
  for (const arg of ["", "&surface=portal", "&surface=reference"]) {
    assert.deepEqual(await permissions(arg), ["openid", "email"]);
  }
  for (const [purpose, suffix] of [["drive","drive.metadata.readonly"],["calendar","calendar.events.readonly"],
    ["inbox","gmail.metadata"],["document","drive.file"],["draft","gmail.compose"],["event","calendar.events"]]) {
    assert.deepEqual(await permissions("&surface=reference&purpose=" + purpose), ["openid","email",prefix + suffix]);
  }
  for (const arg of ["&purpose=tasks","&purpose=__proto__","&purpose=contacts","&surface=portal&purpose=inbox","&surface=https://invalid.example"]) {
    assert.equal((await call("?op=connect" + arg)).statusCode, 400);
  }
});

test("expired Workspace sessions are visible, disconnect clears the expiry marker and pending consent", async () => {
  const cookie = "__Host-cali_workspace_seen=1";
  const result = await call("?op=status", {headers:{cookie}});
  assert.deepEqual(JSON.parse(result.text), {state:"session_expired"});
  const write = await call("?op=write", {method:"POST", headers:{origin,cookie}, body:{kind:"draft"}});
  assert.equal(write.statusCode, 401);
  assert.deepEqual(JSON.parse(write.text), {state:"session_expired"});
  const end = await call("?op=disconnect", {method:"POST", headers:{origin,cookie}});
  for (const name of ["state","session","seen"]) {
    assert.ok(end.headers["Set-Cookie"].some(v => v.startsWith("__Host-cali_workspace_" + name + "=") && v.endsWith("Max-Age=0")));
  }
});

test("hosted consent requires the exact authorized origin in the current deployment", async () => {
  const production = { ...env, VERCEL_ENV:"production", CALIBUGAN_PORTAL_HOST:"office.fictional.example" };
  assert.equal((await call("?op=connect",{config:production,headers:{host:"office.fictional.example"}})).statusCode,303);
  const preview = { ...env, VERCEL_ENV:"preview", VERCEL_URL:"trial.fictional.example" };
  for (const host of ["office.fictional.example","trial.fictional.example"]) {
    const res=await call("?op=connect",{config:preview,headers:{host}});
    assert.equal(res.statusCode,403);
    assert.equal(res.headers.Location,undefined);
  }
  const valid=await call("?op=connect",{config:{...preview, GOOGLE_WORKSPACE_ORIGIN:"https://trial.fictional.example"},headers:{host:"trial.fictional.example"}});
  assert.equal(new URL(valid.headers.Location).searchParams.get("redirect_uri"),"https://trial.fictional.example/api/google-workspace-callback");
});
