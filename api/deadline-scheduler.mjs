import { randomUUID } from "node:crypto";
import {
  createMemoryReminderStore,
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

export function createDeadlineSchedulerHandler({
  env = process.env,
  loadDeadlines = async () => [],
  createStore = createMemoryReminderStore,
  dispatcher = null,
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

    const correlationId = `cron-${randomUUID()}`;
    const current = now();
    try {
      const deadlines = await loadDeadlines({ now: current, manilaDate: manilaDateString(current), correlationId });
      const summary = await runDeadlineSchedulerSweep({
        now: current,
        correlationId,
        deadlines,
        store: createStore(),
        dispatcher,
      });
      return reply(res, 200, { status: "ok", ...summary });
    } catch {
      return reply(res, 503, {
        status: "error",
        correlationId,
        error: "Deadline scheduler sweep failed.",
      });
    }
  };
}

export default createDeadlineSchedulerHandler();
