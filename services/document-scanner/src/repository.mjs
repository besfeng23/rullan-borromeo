import { createDocumentMachineAuth } from "../../../app/document-machine-auth.mjs";
import { ScannerError, checkAborted, failUnless } from "./errors.mjs";
import { validateObjectInfo } from "./contract.mjs";

async function jsonLimited(response) {
  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > 128 * 1024) throw new ScannerError("provider_invalid");
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof ScannerError) throw error;
    // A response body can fail after successful HTTP headers (socket reset or
    // timeout). That is a recoverable transport failure, not malformed data.
    throw new ScannerError("provider_unavailable", { retryable: true });
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ScannerError("provider_invalid"); }
}

/** A normal authenticated JWT for one registered scanner principal. The DB and
 * Storage RLS decide authority; no service-role or browser-supplied worker ID. */
export function createScannerRepository(cfg, {
  auth = createDocumentMachineAuth(cfg), fetchImpl = fetch,
} = {}) {
  const base = new URL(cfg.authUrl);
  failUnless(base.protocol === "https:" && !base.username && !base.password &&
    !base.search && !base.hash && base.pathname === "/", "configuration_invalid");
  const baseUrl = base.origin;
  const timeoutMs = cfg.providerTimeoutMs ?? 120_000;

  async function request(path, { signal, ...options } = {}) {
    checkAborted(signal);
    for (let attempt = 0; attempt < 2; attempt++) {
      let token;
      try { token = await auth.getToken(); }
      catch (error) {
        const retryable = error?.status === 503;
        throw new ScannerError(retryable ? "provider_unavailable" : "provider_denied",
          { retryable });
      }
      checkAborted(signal);
      let response;
      try {
        response = await fetchImpl(`${baseUrl}${path}`, {
          ...options,
          headers: { apikey: cfg.authKey, Authorization: `Bearer ${token}`,
            ...options.headers },
          signal: AbortSignal.any([...(signal ? [signal] : []),
            AbortSignal.timeout(timeoutMs)]),
          redirect: "error", cache: "no-store",
        });
      } catch {
        checkAborted(signal);
        throw new ScannerError("provider_unavailable", { retryable: true });
      }
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel().catch(() => {});
        auth.invalidate(token);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        const retryable = response.status >= 500 || response.status === 429;
        throw new ScannerError(retryable ? "provider_unavailable" : "provider_denied",
          { retryable });
      }
      return response;
    }
    throw new ScannerError("provider_denied");
  }

  async function rpc(name, args, { signal } = {}) {
    const response = await request(`/rest/v1/rpc/calibugan_portal_${name}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args), signal,
    });
    return jsonLimited(response);
  }

  return Object.freeze({
    claim(options) { return rpc("scan_claim", {}, options); },
    renew(job, options) {
      return rpc("scan_renew", { job_id: job.jobId, lease_token: job.leaseToken }, options);
    },
    complete(job, { commandId, evidence }, options) {
      return rpc("scan_complete", { job_id: job.jobId, lease_token: job.leaseToken,
        command_id: commandId, evidence }, options);
    },
    async getOriginal(job, { signal } = {}) {
      const suffix = `${encodeURIComponent(job.bucket)}/${job.path.split("/").map(encodeURIComponent).join("/")}`;
      const infoPath = `/storage/v1/object/info/authenticated/${suffix}`;
      const info = async () => validateObjectInfo(await jsonLimited(await request(infoPath,
        { signal, headers: { "Cache-Control": "no-cache" } })), job);
      const before = await info();
      const response = await request(`/storage/v1/object/authenticated/${suffix}`, {
        signal, headers: { "Cache-Control": "no-cache", "Accept-Encoding": "identity" },
      });
      const encoding = response.headers.get("content-encoding");
      const length = response.headers.get("content-length");
      if (!response.body || (encoding && encoding !== "identity") ||
          (length !== null && (!/^\d+$/.test(length) || Number(length) !== job.size))) {
        await response.body?.cancel().catch(() => {});
        throw new ScannerError("object_binding_mismatch");
      }
      return {
        objectId: before.objectId, size: before.size, body: response.body,
        async verifyBinding() {
          const after = await info();
          failUnless(after.objectId === before.objectId && after.size === before.size &&
            after.version === before.version && after.etag === before.etag,
          "object_binding_mismatch");
        },
      };
    },
  });
}
