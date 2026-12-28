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
      now,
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
        recipientEmail: item.recipientEmail || null,
        scope: item.scope || "live",
      });
      const ack = await store.markDispatched(jobResult.job.id, { correlationId, now });
      if (ack?.staleLease) {
        summary.staleLeases = (summary.staleLeases || 0) + 1;
      } else {
        summary.dispatched += 1;
      }
    } catch (error) {
      const nextAttemptCount = (jobResult.job.attemptCount || 0) + 1;
      const errorCode = typeof error?.code === "string" ? error.code.slice(0, 64) : "DISPATCH_ERROR";
      const isPermanent =
        error?.permanent === true ||
        /^SMTP_5\d\d$/.test(errorCode) ||
        errorCode === "NO_RECIPIENT_EMAIL";
      const deadLetter = isPermanent || nextAttemptCount >= (jobResult.job.maxAttempts || maxAttempts);
      const delayMin = RETRY_DELAYS_MINUTES[Math.min(nextAttemptCount - 1, RETRY_DELAYS_MINUTES.length - 1)];
      const nextAttemptAt = new Date(now.getTime() + delayMin * 60_000).toISOString();
      const ack = await store.markFailed(jobResult.job.id, {
        correlationId,
        attemptCount: nextAttemptCount,
        deadLetter,
        nextAttemptAt,
        errorCode,
      });
      if (ack?.staleLease) {
        summary.staleLeases = (summary.staleLeases || 0) + 1;
      } else if (deadLetter) {
        summary.deadLettered += 1;
      } else {
        summary.retrying += 1;
      }
    }
  }

  return summary;
}

/**
 * Loads lawyer-approved, active deadlines from PostgreSQL (nomothea_portal).
 * Never returns proposed, rejected, superseded, cancelled, or completed items.
 */
export async function loadApprovedDeadlinesFromDb(pool) {
  const { rows } = await pool.query(`
    SELECT
      dc.id,
      dc.scope,
      dc.case_id AS "caseId",
      dc.owner_id AS "ownerId",
      oc.file_ref AS "fileRef",
      dc.proposed_due_date::text AS "dueDate",
      dc.state AS "computationState",
      u.email AS "recipientEmail"
    FROM nomothea_portal.deadline_computations dc
    JOIN nomothea_portal.office_cases oc
      ON oc.id = dc.case_id AND oc.scope = dc.scope
    LEFT JOIN nomothea_portal.office_work ow
      ON ow.id = dc.work_id AND ow.scope = dc.scope
    LEFT JOIN auth.users u
      ON u.id = dc.owner_id
    WHERE dc.is_current = true
      AND dc.state = 'approved'
      AND coalesce(ow.state, 'confirmed') <> 'done'
    ORDER BY dc.proposed_due_date ASC, dc.id ASC
  `);
  return rows.map((row) => ({
    ...row,
    state: "confirmed",
    approvalState: "lawyer_approved",
    completed: false,
  }));
}

/**
 * Durable PostgreSQL reminder job store backed by nomothea_portal.deadline_reminder_jobs
 * and append-only nomothea_portal.deadline_reminder_events.
 */
export function createPgReminderStore(pool) {
  const mapRow = (r) => ({
    id: r.id,
    scope: r.scope,
    deadlineId: r.deadline_id,
    caseId: r.case_id,
    ownerId: r.owner_id,
    reminderKind: r.reminder_kind,
    dueDate: r.due_date instanceof Date ? r.due_date.toISOString().slice(0, 10) : String(r.due_date),
    scheduledForManila: r.scheduled_for_manila instanceof Date
      ? r.scheduled_for_manila.toISOString().slice(0, 10)
      : String(r.scheduled_for_manila),
    idempotencyKey: r.idempotency_key,
    status: r.status,
    attemptCount: Number(r.attempt_count || 0),
    maxAttempts: Number(r.max_attempts || 3),
    nextAttemptAt: r.next_attempt_at instanceof Date ? r.next_attempt_at.toISOString() : String(r.next_attempt_at),
    lastErrorCode: r.last_error_code,
    correlationId: r.correlation_id,
    subjectLabel: r.subject_label,
    dispatchedAt: r.dispatched_at ? new Date(r.dispatched_at).toISOString() : null,
  });

  return {
    async enqueueJob(input) {
      const client = await pool.connect();
      const nowIso = (input.now instanceof Date ? input.now : new Date()).toISOString();
      const leaseUntilIso = new Date(Date.parse(nowIso) + 5 * 60_000).toISOString();
      try {
        await client.query("BEGIN");
        const inserted = await client.query(`
          INSERT INTO nomothea_portal.deadline_reminder_jobs (
            scope, deadline_id, case_id, owner_id, reminder_kind, due_date,
            scheduled_for_manila, idempotency_key, max_attempts, next_attempt_at,
            correlation_id, subject_label
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          ON CONFLICT (idempotency_key) DO NOTHING
          RETURNING *
        `, [
          input.scope,
          input.deadlineId,
          input.caseId || null,
          input.ownerId,
          input.reminderKind,
          input.dueDate,
          input.scheduledForManila,
          input.idempotencyKey,
          input.maxAttempts || 3,
          leaseUntilIso,
          input.correlationId,
          input.subjectLabel,
        ]);

        if (inserted.rows.length === 1) {
          const job = mapRow(inserted.rows[0]);
          await client.query(`
            INSERT INTO nomothea_portal.deadline_reminder_events (job_id, event, correlation_id)
            VALUES ($1, 'job.queued', $2)
          `, [job.id, input.correlationId]);
          await client.query("COMMIT");
          return { alreadyProcessed: false, job };
        }

        // Atomic lease claim with fencing token (correlation_id): only one concurrent caller
        // can win an expired pending lease or a retrying job whose backoff window has elapsed.
        const claimed = await client.query(`
          UPDATE nomothea_portal.deadline_reminder_jobs
          SET next_attempt_at = $2::timestamptz,
              correlation_id = $4,
              updated_at = $3::timestamptz
          WHERE idempotency_key = $1
            AND status IN ('pending', 'retrying')
            AND next_attempt_at <= $3::timestamptz
          RETURNING *
        `, [input.idempotencyKey, leaseUntilIso, nowIso, input.correlationId]);

        if (claimed.rows.length === 1) {
          const job = mapRow(claimed.rows[0]);
          await client.query("COMMIT");
          return { alreadyProcessed: false, job };
        }

        const existingRes = await client.query(
          "SELECT * FROM nomothea_portal.deadline_reminder_jobs WHERE idempotency_key = $1",
          [input.idempotencyKey],
        );
        const existing = mapRow(existingRes.rows[0]);
        await client.query("COMMIT");
        return { alreadyProcessed: true, job: existing };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async markDispatched(jobId, { correlationId, now = new Date() }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const updated = await client.query(`
          UPDATE nomothea_portal.deadline_reminder_jobs
          SET status = 'dispatched',
              attempt_count = attempt_count + 1,
              dispatched_at = $2,
              updated_at = $2,
              last_error_code = NULL
          WHERE id = $1
            AND status IN ('pending', 'retrying')
            AND correlation_id = $3
          RETURNING id
        `, [jobId, now.toISOString(), correlationId]);
        if (updated.rows.length === 0) {
          await client.query("COMMIT");
          return { applied: false, staleLease: true };
        }
        await client.query(`
          INSERT INTO nomothea_portal.deadline_reminder_events (job_id, event, correlation_id)
          VALUES ($1, 'job.dispatched', $2)
        `, [jobId, correlationId]);
        await client.query("COMMIT");
        return { applied: true, staleLease: false };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async markFailed(jobId, { correlationId, attemptCount, deadLetter, nextAttemptAt, errorCode }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const updated = await client.query(`
          UPDATE nomothea_portal.deadline_reminder_jobs
          SET status = $2,
              attempt_count = $3,
              last_error_code = $4,
              next_attempt_at = $5,
              updated_at = clock_timestamp()
          WHERE id = $1
            AND status IN ('pending', 'retrying')
            AND correlation_id = $6
          RETURNING id
        `, [jobId, deadLetter ? "dead_letter" : "retrying", attemptCount, errorCode, nextAttemptAt, correlationId]);
        if (updated.rows.length === 0) {
          await client.query("COMMIT");
          return { applied: false, staleLease: true };
        }
        await client.query(`
          INSERT INTO nomothea_portal.deadline_reminder_events (job_id, event, correlation_id, detail)
          VALUES ($1, $2, $3, $4::jsonb)
        `, [
          jobId,
          deadLetter ? "job.dead_lettered" : "job.retry_scheduled",
          correlationId,
          JSON.stringify({ attemptCount, errorCode }),
        ]);
        await client.query("COMMIT");
        return { applied: true, staleLease: false };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

function sanitizeHeaderValue(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim();
}

function isValidEmailAddress(email) {
  return typeof email === "string" && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email.trim());
}

/**
 * Dependency-free SMTP dispatcher using Node built-in net/tls.
 * Supports plain SMTP (Mailpit / local sink), STARTTLS (587), and implicit TLS (465).
 */
export function createSmtpDispatcher({
  host,
  port = 587,
  user = "",
  pass = "",
  from,
  secure = "starttls",
  defaultTo = "",
  timeoutMs = 10_000,
} = {}) {
  if (!host || !isValidEmailAddress(from)) {
    throw new Error("SMTP dispatcher requires a valid host and sender email address.");
  }
  const normalizedSecure = ["tls", "starttls", "none"].includes(secure) ? secure : "starttls";

  return async function dispatch(job) {
    const recipient = isValidEmailAddress(job.recipientEmail)
      ? job.recipientEmail.trim()
      : (isValidEmailAddress(defaultTo) ? defaultTo.trim() : "");
    if (!recipient) {
      const err = new Error("No valid recipient email available for deadline reminder.");
      err.code = "NO_RECIPIENT_EMAIL";
      throw err;
    }

    const net = await import("node:net");
    const tls = await import("node:tls");

    let socket;
    const connectSocket = () => new Promise((resolve, reject) => {
      const opts = { host, port: Number(port) };
      const s = normalizedSecure === "tls" ? tls.connect(opts) : net.connect(opts);
      const timer = setTimeout(() => {
        s.destroy(Object.assign(new Error("SMTP connection timeout"), { code: "SMTP_TIMEOUT" }));
      }, timeoutMs);
      s.once(normalizedSecure === "tls" ? "secureConnect" : "connect", () => {
        clearTimeout(timer);
        resolve(s);
      });
      s.once("error", (e) => {
        clearTimeout(timer);
        reject(Object.assign(e, { code: e.code || "SMTP_CONNECT_ERROR" }));
      });
    });

    const upgradeTls = (plainSocket) => new Promise((resolve, reject) => {
      const secureSocket = tls.connect({ socket: plainSocket, servername: host });
      const timer = setTimeout(() => {
        secureSocket.destroy(Object.assign(new Error("SMTP TLS handshake timeout"), { code: "SMTP_TLS_TIMEOUT" }));
      }, timeoutMs);
      secureSocket.once("secureConnect", () => {
        clearTimeout(timer);
        resolve(secureSocket);
      });
      secureSocket.once("error", (e) => {
        clearTimeout(timer);
        reject(Object.assign(e, { code: e.code || "SMTP_TLS_ERROR" }));
      });
    });

    const makeReader = (s) => {
      let buf = "";
      const queue = [];
      let waiter = null;
      const onData = (chunk) => {
        buf += chunk.toString("utf8");
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (waiter) {
            const w = waiter;
            waiter = null;
            w.resolve(line);
          } else {
            queue.push(line);
          }
        }
      };
      const onErr = (err) => {
        if (waiter) {
          const w = waiter;
          waiter = null;
          w.reject(err);
        }
      };
      s.on("data", onData);
      s.on("error", onErr);
      return {
        async readResponse() {
          const lines = [];
          while (true) {
            const line = queue.length
              ? queue.shift()
              : await new Promise((resolve, reject) => {
                  const t = setTimeout(() => reject(Object.assign(new Error("SMTP read timeout"), { code: "SMTP_TIMEOUT" })), timeoutMs);
                  waiter = {
                    resolve: (v) => { clearTimeout(t); resolve(v); },
                    reject: (e) => { clearTimeout(t); reject(e); },
                  };
                });
            lines.push(line);
            if (/^\d{3} /.test(line)) {
              return { code: Number(line.slice(0, 3)), text: lines.join("\n") };
            }
          }
        },
        detach() {
          s.off("data", onData);
          s.off("error", onErr);
        },
      };
    };

    const cmd = async (s, reader, line, expectedCodes) => {
      s.write(`${line}\r\n`);
      const res = await reader.readResponse();
      if (!expectedCodes.includes(res.code)) {
        const err = new Error(`SMTP unexpected status ${res.code}`);
        err.code = `SMTP_${res.code}`;
        throw err;
      }
      return res;
    };

    socket = await connectSocket();
    let reader = makeReader(socket);
    try {
      const greeting = await reader.readResponse();
      if (greeting.code !== 220) {
        const err = new Error(`SMTP greeting failed (${greeting.code})`);
        err.code = `SMTP_${greeting.code}`;
        throw err;
      }

      await cmd(socket, reader, "EHLO rullan-borromeo.local", [250]);

      if (normalizedSecure === "starttls") {
        await cmd(socket, reader, "STARTTLS", [220]);
        reader.detach();
        socket = await upgradeTls(socket);
        reader = makeReader(socket);
        await cmd(socket, reader, "EHLO rullan-borromeo.local", [250]);
      }

      if (user && pass) {
        await cmd(socket, reader, "AUTH LOGIN", [334]);
        await cmd(socket, reader, Buffer.from(user, "utf8").toString("base64"), [334]);
        await cmd(socket, reader, Buffer.from(pass, "utf8").toString("base64"), [235]);
      }

      const cleanFrom = sanitizeHeaderValue(from);
      const cleanTo = sanitizeHeaderValue(recipient);
      const cleanSubject = sanitizeHeaderValue(job.subjectLabel);
      const bodyLines = [
        `From: Rullan-Borromeo Law <${cleanFrom}>`,
        `To: <${cleanTo}>`,
        `Subject: ${cleanSubject}`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${randomUUID()}@rullan-borromeo.local>`,
        `MIME-Version: 1.0`,
        `Content-Type: text/plain; charset=utf-8`,
        "",
        "This is an automated docket deadline notice from Rullan-Borromeo Law.",
        `Reminder tier: ${sanitizeHeaderValue(job.reminderKind)}`,
        `Approved due date: ${sanitizeHeaderValue(job.dueDate)}`,
        `Correlation ID: ${sanitizeHeaderValue(job.correlationId)}`,
        "",
        "No privileged matter narrative or client PII is included in this email.",
        "Sign in to the secure portal with authenticator MFA to review the filing record.",
      ];
      // Dot-stuff per RFC 5321 §4.5.2
      const safeBody = bodyLines.map((l) => (l.startsWith(".") ? `.${l}` : l)).join("\r\n");

      await cmd(socket, reader, `MAIL FROM:<${cleanFrom}>`, [250]);
      await cmd(socket, reader, `RCPT TO:<${cleanTo}>`, [250, 251]);
      await cmd(socket, reader, "DATA", [354]);
      await cmd(socket, reader, `${safeBody}\r\n.`, [250]);
      await cmd(socket, reader, "QUIT", [221, 250]).catch(() => {});
    } finally {
      reader.detach();
      socket.end();
      socket.destroy();
    }
  };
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
      const nowMs = (input.now instanceof Date ? input.now : new Date()).getTime();
      const leaseUntilIso = new Date(nowMs + 5 * 60_000).toISOString();
      const existing = jobsByKey.get(input.idempotencyKey);
      if (existing) {
        if (
          existing.status === "dispatched" ||
          existing.status === "dead_letter" ||
          existing.status === "cancelled"
        ) {
          return { alreadyProcessed: true, job: existing };
        }
        if (existing.nextAttemptAt && Date.parse(existing.nextAttemptAt) > nowMs) {
          return { alreadyProcessed: true, job: existing };
        }
        existing.nextAttemptAt = leaseUntilIso;
        existing.correlationId = input.correlationId;
        return { alreadyProcessed: false, job: existing };
      }
      const job = {
        id: randomUUID(),
        ...input,
        status: "pending",
        attemptCount: 0,
        nextAttemptAt: leaseUntilIso,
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
      if (!job || !["pending", "retrying"].includes(job.status) || job.correlationId !== correlationId) {
        return { applied: false, staleLease: true };
      }
      job.status = "dispatched";
      job.attemptCount += 1;
      job.dispatchedAt = now.toISOString();
      events.push({ jobId, event: "job.dispatched", correlationId });
      return { applied: true, staleLease: false };
    },
    async markFailed(jobId, { correlationId, attemptCount, deadLetter, nextAttemptAt, errorCode }) {
      const job = jobsById.get(jobId);
      if (!job || !["pending", "retrying"].includes(job.status) || job.correlationId !== correlationId) {
        return { applied: false, staleLease: true };
      }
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
      return { applied: true, staleLease: false };
    },
  };
}
