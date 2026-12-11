import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Evaluate only locally captured counts, manifest digests and the worker's
// loopback readout. No login, SQL execution, network calls or state changes.
const count = n => Number.isSafeInteger(n) && n >= 0;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const fields = (data, names, predicate) => record(data) && names.split(" ").every(k => predicate(data[k]));
const bool = v => typeof v === "boolean";
const receipt = v => record(v) && v.schema === 1 && typeof v.observedAt === "string" &&
  Number.isFinite(Date.parse(v.observedAt));
const parity = v => receipt(v) && fields(v, "fileCount releaseCount activeUploads recordCount", count)
  && typeof v.manifestSha256 === "string" && /^[a-f0-9]{64}$/.test(v.manifestSha256);
const health = v => receipt(v) &&
  fields(v, "staging activated uploads supportedPolicy privateBuckets scannerRegistered gatewayRegistered", bool) &&
  fields(v, "untrackedObjects missingStagingParts unavailableReleases openUploads openLeases originalBytesCharged originalBytesLimit stagingBytesCharged stagingBytesLimit", count) &&
  fields(v.queue, "waiting leased expiredLeases overdue oldestSeconds", count) &&
  fields(v.inventory, "files absent mismatched usable unqueued pending failed blocked stale due", count);
const worker = v => record(v) && typeof v.observedAt === "string" && Number.isFinite(Date.parse(v.observedAt)) &&
  bool(v.ready) && bool(v.busy) && fields(v.counters, "polls empty clean infected integrity_blocked error pollFailures leaseLosses outages recoveries", count);
const unavailable = () => ({ observed: false, checksPassed: false, activationAuthorized: false,
  issues: ["observation_missing_or_invalid"] });

export function assessDocuments(input, now = Date.now()) {
  if (!record(input) || !Number.isFinite(now)) return unavailable();
  const { before, after, scan: s, worker: w } = input;
  if (!parity(before) || !parity(after) || !health(s) || !worker(w)) return unavailable();
  const issues = [];
  const flag = (condition, key) => { if (condition) issues.push(key); };
  const stale = (at, max) => typeof at !== "string" || !Number.isFinite(Date.parse(at)) ||
    now - Date.parse(at) > max || Date.parse(at) > now + 5000;
  const i = s.inventory, q = s.queue;
  flag([after,s,w].some(x => stale(x.observedAt, 120_000)) ||
    Date.parse(before.observedAt) >= Date.parse(after.observedAt), "stale_or_unordered_observation");
  flag(!w.ready || w.issue !== null || !count(w.definitionsAgeSeconds) ||
    w.definitionsAgeSeconds > 172800 || !w.counters.polls ||
    stale(w.lastPollAt, 120_000), "worker_unavailable");
  flag(w.busy || q.leased || q.waiting || q.expiredLeases || q.overdue || q.oldestSeconds, "queue_not_drained");
  flag(!s.staging || !s.supportedPolicy || !s.privateBuckets || !s.scannerRegistered ||
    !s.gatewayRegistered || (s.uploads && !s.activated), "configuration_incomplete");
  flag(before.activeUploads || after.activeUploads || s.openUploads || s.openLeases, "transfer_in_progress");
  flag(before.manifestSha256 !== after.manifestSha256 ||
    ["fileCount", "releaseCount", "recordCount"].some(k => before[k] !== after[k]) ||
    i.files !== after.fileCount || i.files + after.releaseCount > after.recordCount, "inventory_changed");
  flag(!i.files, "no_originals_tested");
  flag(i.absent || i.mismatched || s.missingStagingParts || s.untrackedObjects, "storage_mismatch");
  flag(i.unqueued || i.pending || i.failed || i.blocked || i.stale || i.due || i.usable !== i.files,
    "originals_need_review");
  flag(s.unavailableReleases, "released_original_unavailable");
  flag(s.originalBytesCharged >= s.originalBytesLimit || s.stagingBytesCharged >= s.stagingBytesLimit,
    "capacity_exhausted");
  return { observed: true, checksPassed: issues.length === 0, activationAuthorized: false,
    stage: s.activated ? (s.uploads ? "active" : "uploads_paused") : (s.staging ? "staging" : "inactive"),
    issues };
}

async function main() {
  let report;
  try {
    if (process.argv.length !== 6) throw Error();
    const [before,after,scan,worker] = await Promise.all(process.argv.slice(2).map(async path => {
      const file = await stat(path);
      if (!file.isFile() || file.size > 32_768) throw Error();
      const data = await readFile(path, "utf8");
      if (data.length > 32_768) throw Error();
      return JSON.parse(data);
    }));
    report = assessDocuments({before,after,scan,worker});
  } catch { report = unavailable(); }
  process.stdout.write(JSON.stringify(report) + "\n");
  process.exitCode = report.checksPassed ? 0 : report.observed ? 1 : 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
