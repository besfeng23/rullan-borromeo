// Loopback transport for an isolated, disposable Supabase test stack.
// The service classes still enforce their normal origin, role and identity
// checks. No caller may supply an endpoint, authorization override or verdict.
import { createDocumentMachineAuth } from "../../app/document-machine-auth.mjs";
import { createPrivateDocumentStore } from "../../app/private-document-store.mjs";
import { createScannerRepository } from "../../services/document-scanner/src/repository.mjs";
import { createClamdClient } from "../../services/document-scanner/src/clamd.mjs";
import { scanNext } from "../../services/document-scanner/src/worker.mjs";

const alias = "https://isolatedfixture.supabase.co";
const loopback = "http://127.0.0.1:19180";

async function localRequest(url, options = {}) {
  const parsed = new URL(url);
  if (
    parsed.origin !== alias ||
    parsed.username ||
    parsed.password ||
    !/^\/(?:auth\/v1\/token$|rest\/v1\/rpc\/calibugan_portal_[a-z_]+$|storage\/v1\/object\/)/.test(
      parsed.pathname,
    )
  )
    throw Error("Unexpected local transport destination.");
  return fetch(loopback + parsed.pathname + parsed.search, {
    ...options,
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: options.signal ?? AbortSignal.timeout(15000),
  });
}

async function provider(url, options) {
  const response = await localRequest(url, options);
  return {
    ok: response.ok,
    status: response.status,
    data: await response.json().catch(() => ({})),
  };
}

export function setup({ anonKey, gateway, scanner, clamPort }) {
  if (
    !Number.isInteger(clamPort) ||
    clamPort < 1024 ||
    clamPort > 65535 ||
    gateway.id === scanner.id ||
    gateway.email === scanner.email
  )
    throw Error("Invalid isolated service configuration.");
  const cfg = { authUrl: alias, authKey: anonKey };
  const auth = ({ id, email, password }) =>
    createDocumentMachineAuth(
      {
        ...cfg,
        machineUserId: id,
        machineEmail: email,
        machinePassword: password,
      },
      { provider },
    );
  const documentStore = createPrivateDocumentStore(cfg, {
    auth: auth(gateway),
    fetchImpl: localRequest,
    provider,
  });
  const repository = createScannerRepository(cfg, {
    auth: auth(scanner),
    fetchImpl: localRequest,
  });
  const clamd = createClamdClient({ host: "127.0.0.1", port: clamPort });
  return Object.freeze({
    documentStore,
    async scan() {
      const completed = await scanNext({ repository, clamd });
      return completed
        ? { outcome: completed.outcome, reason: completed.reason ?? null }
        : null;
    },
  });
}
