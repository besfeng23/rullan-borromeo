import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  createPgReminderStore,
  createSmtpDispatcher,
  loadApprovedDeadlinesFromDb,
  manilaDateString,
  runDeadlineSchedulerSweep,
  verifySchedulerSecret,
} from "../app/deadline-scheduler.mjs";

function reply(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(data));
}

function logEvent(payload) {
  console.log(JSON.stringify({ service: "nomothea-deadline-scheduler", ...payload }));
}

function resolveRuntimeDeps(env) {
  const dbUrl = env.NOMOTHEA_DATABASE_URL || env.DATABASE_URL || "";
  const smtpHost = env.SMTP_HOST || "";
  const smtpPort = Number(env.SMTP_PORT || 587);
  const smtpFrom = env.SMTP_FROM || "";
  const smtpSecure = env.SMTP_SECURE || (smtpPort === 465 ? "tls" : "starttls");

  if (!dbUrl || !smtpHost || !smtpFrom) {
    return null;
  }

  return {
    dbUrl,
    smtp: {
      host: smtpHost,
      port: smtpPort,
      user: env.SMTP_USER || "",
      pass: env.SMTP_PASS || "",
      from: smtpFrom,
      secure: smtpSecure,
      defaultTo: env.SMTP_DEFAULT_TO || "",
    },
  };
}

export function createDeadlineSchedulerHandler({
  env = process.env,
  loadDeadlines = null,
  createStore = null,
  dispatcher = null,
  createPool = (connectionString) => new pg.Pool({ connectionString, max: 2, connectionTimeoutMillis: 10_000 }),
  logger = logEvent,
  now = () => new Date(),
} = {}) {
  return async function handler(req, res) {
    if (req.method !== "GET" && req.method !== "POST") {
      return reply(res, 405, { error: "Method not allowed." });
    }
    const secret = env.CRON_SECRET || env.NOMOTHEA_SCHEDULER_SECRET || "";
    if (secret.length < 16) {
      return reply(res, 503, { error: "Deadline scheduler secret is not configured." });
    }
    if (!verifySchedulerSecret(req.headers?.authorization || "", secret)) {
      return reply(res, 401, { error: "Unauthorized scheduler invocation." });
    }

    const useInjected = typeof loadDeadlines === "function" && typeof createStore === "function";
    const runtimeDeps = useInjected ? null : resolveRuntimeDeps(env);
    if (!useInjected && !runtimeDeps) {
      logger({ event: "scheduler.disabled", reason: "missing_db_or_smtp_env" });
      return reply(res, 503, {
        status: "disabled",
        error: "Deadline scheduler requires database and SMTP configuration.",
      });
    }

    const correlationId = `cron-${randomUUID()}`;
    const current = now();
    const startedAt = Date.now();
    let pool = null;

    try {
      let activeLoadDeadlines = loadDeadlines;
      let activeStore;
      let activeDispatcher = dispatcher;

      if (useInjected) {
        activeStore = createStore();
      } else {
        pool = createPool(runtimeDeps.dbUrl);
        activeLoadDeadlines = () => loadApprovedDeadlinesFromDb(pool);
        activeStore = createPgReminderStore(pool);
        activeDispatcher = dispatcher || createSmtpDispatcher(runtimeDeps.smtp);
      }

      const deadlines = await activeLoadDeadlines({
        now: current,
        manilaDate: manilaDateString(current),
        correlationId,
      });

      const summary = await runDeadlineSchedulerSweep({
        now: current,
        correlationId,
        deadlines,
        store: activeStore,
        dispatcher: activeDispatcher,
      });

      logger({
        event: "scheduler.completed",
        correlationId,
        manilaDate: summary.manilaDate,
        evaluated: summary.evaluated,
        skippedUnapproved: summary.skippedUnapproved,
        queued: summary.queued,
        deduplicated: summary.deduplicated,
        dispatched: summary.dispatched,
        retrying: summary.retrying,
        deadLettered: summary.deadLettered,
        staleLeases: summary.staleLeases || 0,
        durationMs: Date.now() - startedAt,
      });

      return reply(res, 200, { status: "ok", ...summary });
    } catch (error) {
      logger({
        event: "scheduler.failed",
        correlationId,
        errorCode: typeof error?.code === "string" ? error.code.slice(0, 64) : "SCHEDULER_ERROR",
        durationMs: Date.now() - startedAt,
      });
      return reply(res, 503, {
        status: "error",
        correlationId,
        error: "Deadline scheduler sweep failed.",
      });
    } finally {
      if (pool && typeof pool.end === "function") {
        await pool.end().catch(() => {});
      }
    }
  };
}

export default createDeadlineSchedulerHandler();
