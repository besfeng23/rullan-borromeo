import {
  Problem,
  choice,
  digest,
  requireThat,
  seal,
  unseal,
  uuid,
  value,
} from "./common.mjs";
import { prepareAnalysis } from "./assisted-analysis.mjs";
import { prepareDraft } from "./assisted-draft.mjs";
const model = "gemini-3.5-flash-lite";
const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/models/" +
  model +
  ":generateContent";
const stale =
  "The source, access or matter changed. Refresh and inspect the comparison again.";
const failed =
  "Gemini could not return a complete, checkable result. Continue with manual review.";
const blocked =
  "Only individually approved fictional examples can be sent. Ordinary review remains available.";
const hash = (obj) => digest(JSON.stringify(obj));
const current = (ok) => requireThat(ok, 409, stale);
function principal(user) {
  const factors = user?.factors
    ?.filter((f) => f.factor_type === "totp" && f.status === "verified" && f.id)
    .map((f) => f.id)
    .sort();
  requireThat(
    user?.aal === "aal2" &&
      user.sessionId &&
      user.expiresAt > Date.now() &&
      factors?.length,
    401,
    "Verify your sign-in before continuing.",
  );
  return hash([user.actor, user.sessionId, factors]);
}
function controls(env, id) {
  const approved = String(env.CALIBUGAN_ASSISTANCE_DIGESTS || "")
    .split(",")
    .map((v) => v.trim());
  const key = env.CALIBUGAN_ASSISTANCE_RECEIPT_KEY;
  const eligible =
    env.CALIBUGAN_ASSISTANCE === "review" &&
    approved.length <= 50 &&
    approved.includes(id) &&
    !!env.CALIBUGAN_GEMINI_API_KEY?.trim() &&
    /^[0-9a-f]{64}$/i.test(key || "");
  return { eligible, key: eligible ? Buffer.from(key, "hex") : null };
}
function proof(key, token, kind, binding) {
  let data;
  try {
    data = unseal(key, value(token, 4096), "matter-" + kind + "-v1");
  } catch {
    current(false);
  }
  current(data?.binding === binding && data.until > Date.now());
  return data;
}
function sign(key, kind, binding, extra = {}) {
  return seal(
    key,
    {
      binding,
      until:
        Date.now() +
        (kind === "selection" && extra.writing ? 90 : 10) * 60 * 1000,
      ...extra,
    },
    "matter-" + kind + "-v1",
  );
}
async function generate({ env, sendModel = globalThis.fetch, signal }, body) {
  const timer = AbortSignal.timeout(15000);
  const cancel = signal ? AbortSignal.any([signal, timer]) : timer;
  const start = Date.now();
  try {
    cancel.throwIfAborted();
    const res = await sendModel(endpoint, {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": env.CALIBUGAN_GEMINI_API_KEY,
      },
      body,
      signal: cancel,
    });
    if (
      !res.ok ||
      !/^application\/json\b/i.test(res.headers.get("content-type") || "")
    )
      throw Error();
    const reader = res.body.getReader();
    let size = 0;
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 49152) {
        await reader.cancel();
        throw Error();
      }
      chunks.push(value);
    }
    cancel.throwIfAborted();
    const json = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
    const [one] = json.candidates,
      parts = one.content.parts;
    if (
      !Array.isArray(json.candidates) ||
      json.candidates.length !== 1 ||
      one.finishReason !== "STOP" ||
      !Array.isArray(parts) ||
      parts.length !== 1 ||
      typeof parts[0].text !== "string" ||
      Object.keys(parts[0]).some(
        (k) => !["text", "thoughtSignature"].includes(k),
      )
    )
      throw Error();
    const tokens = json.usageMetadata?.totalTokenCount;
    return {
      raw: JSON.parse(parts[0].text),
      usage: {
        milliseconds: Date.now() - start,
        tokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null,
      },
    };
  } catch {
    if (signal?.aborted)
      throw new Problem(409, "Comparison cancelled. No suggestion was saved.");
    throw new Problem(timer.aborted ? 504 : 502, failed);
  }
}
async function snapshot(ctx, p, packet) {
  const { s, user, rpc, env, signal } = ctx;
  requireThat(s === "review", 403, blocked);
  const actor = principal(user),
    caseId = uuid(p.caseId),
    purpose = choice(p.purpose, ["analysis", "draft"]);
  const order =
    purpose === "draft" && Array.isArray(p.sources)
      ? p.sources.find(
          (id) => typeof id === "string" && id.startsWith("order:"),
        )
      : null;
  const focus = order ? uuid(order.slice(6)) : null;
  current(!signal?.aborted);
  packet ??= await rpc("review", {
    s,
    op: "detail",
    b: { caseId, ...(focus ? { focus } : {}) },
  });
  const d = packet?.detail;
  current(
    packet?.ownerId === user.actor &&
      packet.incomplete === false &&
      packet.frame === value(p.frame, 64, 64) &&
      d?.cases?.length === 1 &&
      d.cases[0].id === caseId &&
      d.cases[0].stage === "engaged" &&
      [d.entries, d.work, d.files, packet.releases, packet.cleanFiles].every(
        Array.isArray,
      ) &&
      d.work.length === d.work_count &&
      d.entries.length === d.entry_count &&
      [...d.work, ...d.entries, ...d.files].every((r) => r.case_id === caseId),
  );
  const decision = focus && packet.changes?.find((c) => c.id === focus);
  const fileId = uuid(purpose === "analysis" ? p.fileId : decision?.file_id),
    fileHash = value(
      purpose === "analysis" ? p.fileHash : decision?.file_hash,
      64,
      64,
    );
  const locator = value(
    purpose === "analysis" ? p.locator : decision?.locator,
    150,
  );
  current(
    packet.fileHashes?.[fileId] === fileHash &&
      packet.cleanFiles.includes(fileId) &&
      d.files.some((f) => f.id === fileId && f.can_download === true),
  );
  let prepared,
    selection = null;
  if (purpose === "analysis") prepared = prepareAnalysis(packet, p);
  else {
    const collection = await rpc("research", { s, op: "list", b: { caseId } });
    current(Array.isArray(collection?.items) && !collection.incomplete);
    prepared = await prepareDraft({
      packet,
      items: collection.items,
      payload: p,
      signal,
    });
    selection = [
      p.sources,
      p.claims || [],
      p.workId || null,
      p.sources.map((id) => collection.items.find((i) => i.id === id)),
    ];
  }
  const { system, schema, materials, validate, coverage } = prepared;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify(materials) }] }],
    generationConfig: {
      candidateCount: 1,
      maxOutputTokens: 3072,
      responseMimeType: "application/json",
      responseJsonSchema: schema,
    },
  });
  requireThat(
    Buffer.byteLength(body) <= 24576,
    400,
    "Narrow the selected passages before requesting assistance.",
  );
  const id = hash([model, purpose, body]),
    binding = hash([
      actor,
      s,
      caseId,
      packet.frame,
      fileId,
      fileHash,
      locator,
      id,
      selection,
    ]);
  const { eligible, key } = controls(env, id);
  current(!signal?.aborted);
  return {
    binding,
    async verifyReferences() {
      if (!selection) return;
      // The research collection is deliberately outside the matter frame.
      // Re-read after public I/O and immediately before every disclosure.
      const latest = await rpc("research", { s, op: "list", b: { caseId } });
      current(
        Array.isArray(latest?.items) &&
          !latest.incomplete &&
          hash(selection[3]) ===
            hash(
              p.sources.map((id) =>
                latest.items.find((item) => item.id === id),
              ),
            ),
      );
    },
    key,
    body,
    validate,
    caseId,
    fileId,
    fileHash,
    preview: {
      materials,
      model,
      digest: id,
      eligible,
      reason: eligible ? "" : blocked,
      coverage:
        coverage ||
        "Only the selected order, supporting excerpts and displayed records are compared. Check the remaining file separately.",
    },
  };
}
async function recheck(ctx) {
  current(
    !ctx.signal?.aborted &&
      principal(await ctx.reauthorize()) === principal(ctx.user),
  );
}
export async function assist(ctx, p) {
  const view = await snapshot(ctx, p);
  const { preview, key, binding, caseId, fileId, fileHash } = view;
  await recheck(ctx);
  if (p.preview === true) {
    await view.verifyReferences();
    return {
      ...preview,
      previewReceipt: key ? sign(key, "preview", binding) : null,
    };
  }
  requireThat(key && p.confirmed === true && p.preview === false, 403, blocked);
  current(p.digest === preview.digest);
  proof(key, p.previewReceipt, "preview", binding);
  // Atomic reservation checks the frame, scan, owner and budget. Failed and
  // cancelled network attempts also consume their slot. No automatic retry.
  const quota = await ctx.rpc("review", {
    s: ctx.s,
    op: "assist.reserve",
    b: {
      caseId,
      fileId,
      fileHash,
      frame: p.frame,
      confirmed: true,
      requestId: uuid(p.requestId),
      fingerprint: preview.digest,
    },
  });
  requireThat(
    quota?.reserved === true,
    429,
    "This check has already run or the review allowance has been reached. Continue manually.",
  );
  await view.verifyReferences();
  current(!ctx.signal?.aborted && controls(ctx.env, preview.digest).eligible);
  const { raw, usage } = await generate(ctx, view.body);
  await recheck(ctx);
  const fresh = await snapshot(ctx, p);
  current(fresh.binding === binding && fresh.key?.equals(key));
  const result = fresh.validate(raw);
  await recheck(ctx);
  await fresh.verifyReferences();
  const receipt = sign(key, "selection", binding, {
    effects: (result.effects || []).map(hash),
    writing: p.purpose === "draft",
  });
  return {
    result,
    model,
    digest: preview.digest,
    coverage: preview.coverage,
    receipt,
    usage,
  };
}
export async function approvedEffects(ctx, p, packet, impacts) {
  const view = await snapshot(ctx, { ...p, purpose: "analysis" }, packet);
  requireThat(view.key, 403, blocked);
  const { effects, receipt } = p.assistance,
    allowed = proof(view.key, receipt, "selection", view.binding).effects;
  current(Array.isArray(effects) && effects.length > 0 && effects.length <= 8);
  const used = new Set();
  for (const e of effects) {
    const fingerprint = hash(e);
    current(allowed.includes(fingerprint) && !used.has(fingerprint));
    used.add(fingerprint);
    let hit = impacts.find((r) => r.type === e.type && r.id === e.id);
    if (!hit) {
      hit = { ...e };
      impacts.push(hit);
    }
    (hit.pairs ??= []).push({
      source: e.source,
      excerpt: e.excerpt,
      note: [e.connection, e.change, e.reason, e.missing, e.review].join(" · "),
    });
  }
  await recheck(ctx);
  return impacts;
}

// Counsel may edit every word. Bind the referenced material and the reviewer,
// never equate a matching digest with approval of the resulting prose.
export async function checkDraft(ctx, p) {
  const { receipt, reviewed, draftType, workId, style } = p.assistance;
  requireThat(
    reviewed === true,
    400,
    "Check the writing and supporting passages before saving.",
  );
  const order = p.sources.find(
    (id) => typeof id === "string" && id.startsWith("order:"),
  );
  const packet = await ctx.rpc("review", {
    s: ctx.s,
    op: "detail",
    b: {
      caseId: uuid(p.caseId),
      ...(order ? { focus: uuid(order.slice(6)) } : {}),
    },
  });
  // An acknowledged insertion changes its own frame. Only the immutable,
  // same-matter ID may reach the database's exact-content replay check.
  const replay = packet.detail?.entries?.some(
    (e) => e.id === p.id && e.kind === "draft" && e.case_id === p.caseId,
  );
  const fresh = await snapshot(
    ctx,
    { ...p, purpose: "draft", draftType, style, workId },
    replay ? { ...packet, frame: p.frame } : packet,
  );
  requireThat(fresh.key, 403, blocked);
  proof(fresh.key, receipt, "selection", fresh.binding);
  await recheck(ctx);
}
