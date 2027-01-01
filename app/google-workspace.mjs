import {
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { seal, unseal } from "./common.mjs";
import { googleReference } from "../preview/ui/google-links.js";
import { extraReadScopes, extraReadViews } from "./google-workspace-extra.mjs";

export const workspaceScopes = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
  "https://www.googleapis.com/auth/gmail.metadata",
];
const writeScopes = {
  document: "https://www.googleapis.com/auth/drive.file",
  event: "https://www.googleapis.com/auth/calendar.events",
  draft: "https://www.googleapis.com/auth/gmail.compose",
};
function enabledWrites(c) {
  return [
    c.folder ? "document" : "",
    c.calendar ? "event" : "",
    c.drafts ? "draft" : "",
  ].filter(Boolean);
}
const b64 = (n = 32) => randomBytes(n).toString("base64url");
const nowSec = () => Math.floor(Date.now() / 1000);
const base = "/api/google-workspace";
const callbackPath = "/api/google-workspace-callback";
const stateCookie = "__Host-nomothea_workspace_state";
const sessionCookie = "__Host-nomothea_workspace_session";
const googleId = (s) =>
  typeof s === "string" && /^[A-Za-z0-9_-]{1,250}$/.test(s);
const bounded = (v, n = 200) => (typeof v === "string" ? v.slice(0, n) : "");
const hostRx = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
export function workspaceConfig(env = process.env) {
  const clientId = env.GOOGLE_WORKSPACE_CLIENT_ID;
  const clientSecret = env.GOOGLE_WORKSPACE_CLIENT_SECRET;
  const keyText = env.GOOGLE_WORKSPACE_SESSION_KEY;
  const domain = String(env.GOOGLE_WORKSPACE_DOMAIN || "")
    .trim()
    .toLowerCase();
  const emails = String(env.GOOGLE_WORKSPACE_ALLOWED_EMAILS || "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  let origin;
  try {
    origin = new URL(env.GOOGLE_WORKSPACE_ORIGIN);
  } catch {
    return null;
  }
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.port ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    !/^[A-Za-z0-9_.-]+\.apps\.googleusercontent\.com$/.test(clientId || "") ||
    !clientSecret ||
    !/^[a-f\d]{64}$/i.test(keyText || "") ||
    !hostRx.test(domain) ||
    !emails.length ||
    emails.some(
      (x) => !/^[^\s@]+@[^\s@]+$/.test(x) || !x.endsWith("@" + domain),
    )
  )
    return null;
  return {
    origin: origin.origin,
    redirect: origin.origin + callbackPath,
    clientId,
    clientSecret,
    key: Buffer.from(keyText, "hex"),
    domain,
    emails: new Set(emails),
    folder: googleId(env.GOOGLE_WORKSPACE_SHARED_FOLDER_ID)
      ? env.GOOGLE_WORKSPACE_SHARED_FOLDER_ID
      : "",
    calendar: /^[A-Za-z0-9_.-]{4,200}@[A-Za-z0-9_.-]{4,150}$/.test(
      env.GOOGLE_WORKSPACE_OFFICE_CALENDAR_ID || "",
    )
      ? env.GOOGLE_WORKSPACE_OFFICE_CALENDAR_ID
      : "",
    drafts: env.GOOGLE_WORKSPACE_ENABLE_DRAFTS === "true",
    contacts: env.GOOGLE_WORKSPACE_ENABLE_CONTACTS === "true",
    tasks: env.GOOGLE_WORKSPACE_ENABLE_TASKS === "true",
  };
}
function same(a, b) {
  const x = Buffer.from(String(a || "")),
    y = Buffer.from(String(b || ""));
  return !!x.length && x.length === y.length && timingSafeEqual(x, y);
}
function allowed(c, claims) {
  const mail = String(claims?.email || "").toLowerCase();
  return (
    claims?.email_verified === true &&
    claims?.hd === c.domain &&
    c.emails.has(mail)
  );
}
export function workspaceIdentity(c, claims, requestNonce, current = nowSec()) {
  return Boolean(
    allowed(c, claims) &&
    ["https://accounts.google.com", "accounts.google.com"].includes(
      claims.iss,
    ) &&
    claims.aud === c.clientId &&
    (!claims.azp || claims.azp === c.clientId) &&
    typeof claims.sub === "string" &&
    claims.sub.length > 0 &&
    claims.sub.length <= 255 &&
    Number.isInteger(claims.exp) &&
    claims.exp > current &&
    Number.isInteger(claims.iat) &&
    claims.iat <= current + 30 &&
    claims.iat >= current - 660 &&
    same(claims.nonce, requestNonce),
  );
}
function cookie(name, value, age) {
  return (
    name +
    "=" +
    value +
    "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
    age
  );
}
function readCookie(req, name) {
  return String(req.headers.cookie || "")
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + "="))
    ?.slice(name.length + 1);
}
function openCookie(req, c, name) {
  const value = readCookie(req, name);
  if (!value || value.length > 3800) return null;
  try {
    const x = unseal(c.key, value, name);
    return x?.expires > nowSec() ? x : null;
  } catch {
    return null;
  }
}
function headers(res) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
}
function json(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}
function redirect(res, to) {
  res.statusCode = 303;
  res.setHeader("Location", to);
  res.end();
}
function authorize(c) {
  const state = b64(),
    verifier = b64(),
    nonce = b64(),
    expires = nowSec() + 600;
  const params = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirect,
    response_type: "code",
    scope: [
      ...workspaceScopes,
      ...extraReadScopes(c),
      ...enabledWrites(c).map((k) => writeScopes[k]),
    ].join(" "),
    state,
    nonce,
    hd: c.domain,
    prompt: "select_account",
    access_type: "online",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  return {
    location: "https://accounts.google.com/o/oauth2/v2/auth?" + params,
    cookie: cookie(
      stateCookie,
      seal(c.key, { state, verifier, nonce, expires }, stateCookie),
      600,
    ),
  };
}
async function getJson(fetcher, url, options = {}) {
  const result = await fetcher(url, {
    redirect: "error",
    signal: AbortSignal.timeout(9000),
    ...options,
  });
  if (!result.ok) {
    const e = new Error("Google request failed");
    e.status = result.status;
    throw e;
  }
  return result.json();
}
async function googleClaims(fetcher, idToken) {
  if (typeof idToken !== "string" || idToken.length > 8000)
    throw Error("Invalid ID token");
  const parts = idToken.split(".");
  if (parts.length !== 3 || parts.some((x) => !/^[\w-]+$/.test(x)))
    throw Error("Invalid ID token");
  const head = JSON.parse(Buffer.from(parts[0], "base64url"));
  if (head.alg !== "RS256" || !googleId(head.kid))
    throw Error("Invalid signature type");
  const { keys } = await getJson(
    fetcher,
    "https://www.googleapis.com/oauth2/v3/certs",
  );
  const jwk = keys?.find(
    (k) =>
      k.kid === head.kid &&
      k.kty === "RSA" &&
      k.alg === "RS256" &&
      k.use === "sig",
  );
  if (
    !jwk ||
    !verify(
      "sha256",
      Buffer.from(parts[0] + "." + parts[1]),
      createPublicKey({ key: jwk, format: "jwk" }),
      Buffer.from(parts[2], "base64url"),
    )
  )
    throw Error("Invalid signature");
  return JSON.parse(Buffer.from(parts[1], "base64url"));
}
async function complete(fetcher, c, query, pending) {
  if (
    !pending ||
    !same(query.get("state"), pending.state) ||
    query.has("error")
  )
    throw Error("Authorization expired");
  const code = query.get("code");
  if (!code || code.length > 2048) throw Error("Invalid authorization code");
  const t = await getJson(fetcher, "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: c.redirect,
      code_verifier: pending.verifier,
    }),
  });
  if (
    !/^[A-Za-z0-9._~-]{20,1800}$/.test(t.access_token || "") ||
    t.token_type?.toLowerCase() !== "bearer"
  )
    throw Error("Missing token");
  const claims = await googleClaims(fetcher, t.id_token);
  if (!workspaceIdentity(c, claims, pending.nonce))
    throw Error("Account not authorized");
  const ttl = Math.min(3000, Math.floor(Number(t.expires_in)) - 60);
  if (!Number.isFinite(ttl) || ttl < 60) throw Error("Expired token");
  const scopes = String(t.scope || "")
    .split(" ")
    .filter(
      (x) =>
        workspaceScopes.includes(x) ||
        extraReadScopes(c).includes(x) ||
        enabledWrites(c).some((k) => writeScopes[k] === x),
    );
  return cookie(
    sessionCookie,
    seal(
      c.key,
      {
        email: claims.email,
        hd: claims.hd,
        email_verified: true,
        token: t.access_token,
        scopes,
        expires: nowSec() + ttl,
      },
      sessionCookie,
    ),
    ttl,
  );
}
export async function workspaceOverview(fetcher, user, c = {}) {
  const get = (path, params) =>
    getJson(fetcher, path + (params ? "?" + params : ""), {
      headers: { Authorization: "Bearer " + user.token },
    });
  const has = (suffix) =>
    user.scopes.includes("https://www.googleapis.com/auth/" + suffix);
  const view = async (scope, key, read) => {
    if (!has(scope)) return [key, { status: "permission_missing", items: [] }];
    try {
      return [key, { status: "ready", items: await read() }];
    } catch (e) {
      return [
        key,
        {
          status:
            e.status === 401
              ? "session_expired"
              : e.status === 403
                ? "access_restricted"
                : "unavailable",
          items: [],
        },
      ];
    }
  };
  const drive = view("drive.metadata.readonly", "drive", async () => {
    const q = new URLSearchParams({
      q: "trashed = false",
      pageSize: "12",
      orderBy: "modifiedTime desc",
      fields: "files(id,name,mimeType,webViewLink,resourceKey,driveId)",
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
    });
    const r = await get("https://www.googleapis.com/drive/v3/files", q);
    return (r.files || []).slice(0, 12).flatMap((f) => {
      if (!googleId(f.id)) return [];
      const resource =
        typeof f.resourceKey === "string" &&
        /^[A-Za-z0-9_-]{1,200}$/.test(f.resourceKey)
          ? "?resourcekey=" + f.resourceKey
          : "";
      const isFolder = f.mimeType === "application/vnd.google-apps.folder";
      const ref =
        googleReference(f.webViewLink) ||
        googleReference(
          "https://drive.google.com/" +
            (isFolder ? "drive/folders/" + f.id : "file/d/" + f.id + "/view") +
            resource,
        );
      return ref
        ? [
            {
              name: bounded(f.name),
              kind: ref.kind,
              url: ref.url,
              sharedDrive: !!f.driveId,
            },
          ]
        : [];
    });
  });
  const calendar = view("calendar.events.readonly", "calendar", async () => {
    const q = new URLSearchParams({
      timeMin: new Date().toISOString(),
      timeMax: new Date(Date.now() + 14 * 86400000).toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "10",
      fields: "items(id,start,summary,htmlLink,status)",
    });
    const r = await get(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      q,
    );
    return (r.items || [])
      .slice(0, 10)
      .filter((e) => e.status !== "cancelled")
      .map((e) => {
        let url = "https://calendar.google.com/calendar/u/0/r";
        try {
          const u = new URL(e.htmlLink);
          if (
            u.origin === "https://calendar.google.com" &&
            /^\/calendar\//.test(u.pathname) &&
            !u.username &&
            !u.password
          )
            url = u.href;
        } catch {}
        return {
          title: bounded(e.summary) || "Calendar event",
          date: bounded(e.start?.dateTime || e.start?.date, 48),
          url,
        };
      });
  });
  const inbox = view("gmail.metadata", "inbox", async () => {
    const root = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
    const r = await get(
      root,
      new URLSearchParams({ labelIds: "INBOX", maxResults: "6" }),
    );
    const items = await Promise.all(
      (r.messages || [])
        .slice(0, 6)
        .filter((row) => googleId(row.id))
        .map(async (row) => {
          const q = new URLSearchParams({
            format: "metadata",
            fields: "id,threadId,internalDate,payload(headers)",
          });
          q.append("metadataHeaders", "From");
          q.append("metadataHeaders", "Subject");
          const d = await get(root + "/" + encodeURIComponent(row.id), q);
          const header = (name) =>
            bounded(
              d.payload?.headers?.find((h) => h.name?.toLowerCase() === name)
                ?.value,
            );
          return {
            sender: header("from"),
            subject: header("subject") || "(No subject)",
            url:
              "https://mail.google.com/mail/u/0/#inbox/" +
              (googleId(d.threadId) ? d.threadId : row.id),
          };
        }),
    );
    return items;
  });
  return {
    state: "connected",
    email: user.email,
    actions: enabledWrites(c).filter((k) =>
      user.scopes.includes(writeScopes[k]),
    ),
    ...Object.fromEntries(await Promise.all([
      drive, calendar, inbox, ...extraReadViews(c, view, get),
    ])),
  };
}

const rawEmail =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const plainLine = (v, max) =>
  typeof v === "string" &&
  v.trim().length > 0 &&
  v.trim().length <= max &&
  !/[\u0000-\u001f\u007f]/.test(v);
function manilaTime(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
  )
    return null;
  const n = new Date(value + ":00+08:00");
  if (
    !Number.isFinite(n.getTime()) ||
    new Date(n.getTime() + 8 * 3600000).toISOString().slice(0, 16) !== value
  )
    return null;
  return n;
}
export async function workspaceWrite(fetcher, c, user, kind, b) {
  if (
    !enabledWrites(c).includes(kind) ||
    !user.scopes.includes(writeScopes[kind])
  )
    return { status: 403, state: "permission_missing" };
  if (
    !b ||
    typeof b !== "object" ||
    Array.isArray(b) ||
    JSON.stringify(b).length > 9000 ||
    typeof b.request !== "string" ||
    !/^[a-f0-9]{32}$/.test(b.request)
  )
    return { status: 400, state: "invalid_details" };
  const post = (url, body) =>
    getJson(fetcher, url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + user.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  if (kind === "document") {
    if (!plainLine(b.title, 120))
      return { status: 400, state: "invalid_details" };
    const type = {
      document: "document",
      sheets: "spreadsheet",
      slides: "presentation",
    }[b.format];
    if (!type) return { status: 400, state: "invalid_details" };
    const family = {
      document: "document",
      spreadsheet: "spreadsheets",
      presentation: "presentation",
    }[type];
    const q = new URLSearchParams({
      q:
        "trashed = false and '" +
        c.folder +
        "' in parents and appProperties has { key='caliRequest' and value='" +
        b.request +
        "' }",
      fields: "files(id)",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      pageSize: "1",
    });
    const existing = await getJson(
      fetcher,
      "https://www.googleapis.com/drive/v3/files?" + q,
      { headers: { Authorization: "Bearer " + user.token } },
    );
    const item =
      existing.files?.[0] ||
      (await post(
        "https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id",
        {
          name: b.title.trim(),
          mimeType: "application/vnd.google-apps." + type,
          parents: [c.folder],
          appProperties: { caliRequest: b.request },
        },
      ));
    if (!googleId(item.id)) throw Error("Missing Drive resource");
    return {
      status: 200,
      state: "created",
      url: "https://docs.google.com/" + family + "/d/" + item.id + "/edit",
    };
  }
  if (kind === "event") {
    const start = manilaTime(b.start),
      end = manilaTime(b.end);
    if (
      !plainLine(b.title, 120) ||
      !start ||
      !end ||
      start.getTime() < Date.now() ||
      end <= start ||
      end - start > 8 * 3600000
    )
      return { status: 400, state: "invalid_details" };
    const api =
      "https://www.googleapis.com/calendar/v3/calendars/" +
      encodeURIComponent(c.calendar) +
      "/events";
    try {
      await post(api + "?sendUpdates=none", {
        id: b.request,
        summary: b.title.trim(),
        visibility: "private",
        start: { dateTime: start.toISOString(), timeZone: "Asia/Manila" },
        end: { dateTime: end.toISOString(), timeZone: "Asia/Manila" },
      });
    } catch (e) {
      if (e.status !== 409) throw e;
    }
    return {
      status: 200,
      state: "created",
      url: "https://calendar.google.com/calendar/",
    };
  }
  if (kind === "draft") {
    if (
      !plainLine(b.to, 254) ||
      !rawEmail.test(b.to.trim()) ||
      !plainLine(b.subject, 160) ||
      typeof b.body !== "string" ||
      b.body.length > 6000 ||
      !b.body.trim()
    )
      return { status: 400, state: "invalid_details" };
    const subject =
      "=?UTF-8?B?" + Buffer.from(b.subject.trim()).toString("base64") + "?=";
    const raw = Buffer.from(
      "To: " +
        b.to.trim() +
        "\r\nSubject: " +
        subject +
        "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" +
        Buffer.from(b.body)
          .toString("base64")
          .replace(/.{1,76}/g, "$&\r\n"),
    ).toString("base64url");
    await post("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
      message: { raw },
    });
    return {
      status: 200,
      state: "draft_saved",
      url: "https://mail.google.com/mail/u/0/#drafts",
    };
  }
  return { status: 404, state: "unknown_action" };
}
export async function googleWorkspaceRequest(
  req,
  res,
  { env = process.env, fetcher = fetch } = {},
) {
  headers(res);
  const c = workspaceConfig(env);
  if (!c) return json(res, 200, { state: "not_configured" });
  const url = new URL(req.url || base, c.origin),
    op =
      url.pathname === callbackPath
        ? "callback"
        : url.searchParams.get("op") || "overview";
  if (req.method === "POST" && op === "disconnect") {
    if (req.headers.origin !== c.origin)
      return json(res, 403, { state: "blocked" });
    res.setHeader("Set-Cookie", cookie(sessionCookie, "", 0));
    return json(res, 200, { state: "signed_out" });
  }
  if (req.method === "POST" && op === "write") {
    if (req.headers.origin !== c.origin)
      return json(res, 403, { state: "blocked" });
    const user = openCookie(req, c, sessionCookie);
    if (
      !allowed(c, user) ||
      !/^[A-Za-z0-9._~-]{20,1800}$/.test(user?.token || "")
    )
      return json(res, 403, { state: "signed_out" });
    const b = req.body;
    try {
      const { status, ...result } = await workspaceWrite(
        fetcher,
        c,
        user,
        b?.kind,
        b,
      );
      return json(res, status, result);
    } catch {
      return json(res, 502, { state: "result_not_verified" });
    }
  }
  if (req.method !== "GET")
    return json(res, 405, { state: "method_not_allowed" });
  if (op === "connect") {
    const a = authorize(c);
    res.setHeader("Set-Cookie", a.cookie);
    return redirect(res, a.location);
  }
  if (op === "callback") {
    const clear = cookie(stateCookie, "", 0);
    try {
      const s = await complete(
        fetcher,
        c,
        url.searchParams,
        openCookie(req, c, stateCookie),
      );
      res.setHeader("Set-Cookie", [clear, s]);
      return redirect(res, c.origin + "/#workspace");
    } catch {
      res.setHeader("Set-Cookie", [clear, cookie(sessionCookie, "", 0)]);
      return redirect(res, c.origin + "/?workspace=not-connected#workspace");
    }
  }
  if (op !== "overview") return json(res, 404, { state: "unknown_action" });
  const user = openCookie(req, c, sessionCookie);
  if (
    !allowed(c, user) ||
    !/^[A-Za-z0-9._~-]{20,1800}$/.test(user?.token || "")
  )
    return json(res, 200, { state: "signed_out" });
  return json(res, 200, await workspaceOverview(fetcher, user, c));
}
