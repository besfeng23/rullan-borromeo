import { randomUUID, timingSafeEqual } from "node:crypto";

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const RETRY_DELAYS_MINUTES = [15, 60, 240];

/**
 * Returns YYYY-MM-DD in Asia/Manila (UTC+8, no DST).
 */
export function manilaDateString(now = new Date()) {
  const shifted = new Date(now.getTime() + MANILA_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Computes signed whole-day difference: dueDate - todayDate (both YYYY-MM-DD).
 */
export function calendarDaysUntil(dueDate, todayDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !/^\d{4}-\d{2}-\d{2}$/.test(todayDate)) {
    throw new Error("Invalid ISO calendar date.");
  }
  const dueMs = Date.parse(`${dueDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayDate}T00:00:00Z`);
  return Math.round((dueMs - todayMs) / 86_400_000);
}

/**
 * Maps a confirmed deadline to its reminder tier for the given Manila date, or null if not due for a reminder.
 * Never evaluates unconfirmed/proposed deadlines (lawyer approval gate).
 */
export function classifyReminderKind(deadline, todayManila) {
  if (!deadline || !deadline.dueDate) return null;
  const approved =
    deadline.state === "confirmed" || deadline.approvalState === "lawyer_approved";
  if (!approved || deadline.completed === true || deadline.state === "done") return null;

  const days = calendarDaysUntil(deadline.dueDate, todayManila);
  if (days === 7) return "due_7d";
  if (days === 3) return "due_3d";
  if (days === 1) return "due_1d";
  if (days === 0) return "due_today";
  if (days < 0) return "overdue";
  return null;
}

/**
 * Builds a deterministic idempotency key so repeated scheduler runs never duplicate notifications.
 */
export function buildReminderIdempotencyKey({ scope, deadlineId, reminderKind, dueDate, todayManila }) {
  const anchor = reminderKind === "overdue" ? todayManila : dueDate;
  return `${scope}:${deadlineId}:${reminderKind}:${anchor}`;
}

/**
 * Builds a non-confidential subject label suitable for calendar/reminder notifications.
 * Never includes client names, adverse parties, or privileged narratives.
 */
export function safeReminderSubject(fileRef, reminderKind) {
  const ref = String(fileRef || "MATTER")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^A-Za-z0-9._\-\/ ]/g, "")
    .trim()
    .slice(0, 48) || "MATTER";
  const tag = {
    due_7d: "7-day notice",
    due_3d: "3-day notice",
    due_1d: "1-day notice",
    due_today: "Due today",
    overdue: "Overdue docket item",
  }[reminderKind] || "Docket notice";
  return `[Nomothea] ${tag} · Ref ${ref}`.slice(0, 120);
}

/**
 * Timing-safe Bearer secret verification for Vercel Cron / scheduler invocations.
 */
export function verifySchedulerSecret(authHeader, expectedSecret) {
  if (typeof expectedSecret !== "string" || expectedSecret.length < 16) return false;
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice(7);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Executes one idempotent deadline reminder scheduling & dispatch sweep.
 * - Never auto-approves deadlines.
 * - Deduplicates via store.enqueueJob(job) keyed by idempotencyKey.
 * - Retries transient dispatch failures with bounded exponential backoff, then dead-letters.
 */
export async function runDeadlineSchedulerSweep({
  now = new Date(),
  correlationId = `sched-${randomUUID()}`,
  deadlines = [],
  store,
  dispatcher,
  maxAttempts = 3,
}) {
  if (!store || typeof store.enqueueJob !== "function" || typeof store.markDispatched !== "function" ||
      typeof store.markFailed !== "function") {
    throw new Error("Deadline scheduler requires a durable job store.");
  }
  const todayManila = manilaDateString(now);
  const summary = {
    correlationId,
    manilaDate: todayManila,
    evaluated: 0,
    skippedUnapproved: 0,
    queued: 0,
    deduplicated: 0,
    dispatched: 0,
    retrying: 0,
    deadLettered: 0,
  };

  for (const item of deadlines) {
    summary.evaluated += 1;
    const approved = item?.state === "confirmed" || item?.approvalState === "lawyer_approved";
    if (!approved) {
      summary.skippedUnapproved += 1;
      continue;
    }
    const reminderKind = classifyReminderKind(item, todayManila);
    if (!reminderKind) continue;

    const idempotencyKey = buildReminderIdempotencyKey({
      scope: item.scope || "live",
      deadlineId: item.id,
      reminderKind,
      dueDate: item.dueDate,
      todayManila,
    });
    const subjectLabel = safeReminderSubject(item.fileRef, reminderKind);

    const jobResult = await store.enqueueJob({
      scope: item.scope || "live",
      deadlineId: item.id,
      caseId: item.caseId || null,
      ownerId: item.ownerId,
      reminderKind,
      dueDate: item.dueDate,
      scheduledForManila: todayManila,
      idempotencyKey,
      maxAttempts,
      correlationId,
      subjectLabel,
    });

    if (jobResult.alreadyProcessed) {
      summary.deduplicated += 1;
      continue;
    }
    summary.queued += 1;

    if (!dispatcher) continue;

    try {
      await dispatcher({
        jobId: jobResult.job.id,
        idempotencyKey,
        correlationId,
        subjectLabel,
        dueDate: item.dueDate,
        reminderKind,
      });
      await store.markDispatched(jobResult.job.id, { correlationId, now });
      summary.dispatched += 1;
    } catch (error) {
      const nextAttemptCount = (jobResult.job.attemptCount || 0) + 1;
      const deadLetter = nextAttemptCount >= (jobResult.job.maxAttempts || maxAttempts);
      const delayMin = RETRY_DELAYS_MINUTES[Math.min(nextAttemptCount - 1, RETRY_DELAYS_MINUTES.length - 1)];
      const nextAttemptAt = new Date(now.getTime() + delayMin * 60_000).toISOString();
      const errorCode = typeof error?.code === "string" ? error.code.slice(0, 64) : "DISPATCH_ERROR";
      await store.markFailed(jobResult.job.id, {
        correlationId,
        attemptCount: nextAttemptCount,
        deadLetter,
        nextAttemptAt,
        errorCode,
      });
      if (deadLetter) summary.deadLettered += 1;
      else summary.retrying += 1;
    }
  }

  return summary;
}

/**
 * In-memory durable store adapter for unit/integration tests and dry runs.
 */
export function createMemoryReminderStore() {
  const jobsByKey = new Map();
  const jobsById = new Map();
  const events = [];

  return {
    jobsById,
    events,
    async enqueueJob(input) {
      const existing = jobsByKey.get(input.idempotencyKey);
      if (existing) {
        if (existing.status === "dispatched" || existing.status === "dead_letter" || existing.status === "cancelled") {
          return { alreadyProcessed: true, job: existing };
        }
        return { alreadyProcessed: false, job: existing };
      }
      const job = {
        id: randomUUID(),
        ...input,
        status: "pending",
        attemptCount: 0,
        lastErrorCode: null,
        dispatchedAt: null,
      };
      jobsByKey.set(input.idempotencyKey, job);
      jobsById.set(job.id, job);
      events.push({ jobId: job.id, event: "job.queued", correlationId: input.correlationId });
      return { alreadyProcessed: false, job };
    },
    async markDispatched(jobId, { correlationId, now }) {
      const job = jobsById.get(jobId);
      job.status = "dispatched";
      job.attemptCount += 1;
      job.dispatchedAt = now.toISOString();
      events.push({ jobId, event: "job.dispatched", correlationId });
    },
    async markFailed(jobId, { correlationId, attemptCount, deadLetter, nextAttemptAt, errorCode }) {
      const job = jobsById.get(jobId);
      job.attemptCount = attemptCount;
      job.lastErrorCode = errorCode;
      job.status = deadLetter ? "dead_letter" : "retrying";
      job.nextAttemptAt = nextAttemptAt;
      events.push({
        jobId,
        event: deadLetter ? "job.dead_lettered" : "job.retry_scheduled",
        correlationId,
        detail: { attemptCount, errorCode },
      });
    },
  };
}
