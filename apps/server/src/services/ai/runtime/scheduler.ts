import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { lockAIUser } from "@core/modules/ai/config.js";
import { requireConversationJob, type ConversationJob } from "@core/modules/ai/execution.js";
import { browserAssistantBoundary } from "@core/modules/browser-clipper/access.js";
import { AppError, systemErrorText } from "@core/shared/errors.js";
import { createAISessionEventStore, type DB } from "@db/index.js";
import { transact } from "@db/transactions.js";
import { encodeSystemError } from "@doca/i18n";
import { wakeAIContinuations } from "../continuations.js";
import { aiJobIsIdle } from "../job-activity.js";
import { transientModelFailure } from "../providers.js";
import { parseChatState } from "./state.js";

interface SchedulerOptions {
  maxConcurrentJobs?: number;
  logger?: { error: (obj: unknown, message?: string) => void };
  run: (job: ConversationJob, signal: AbortSignal) => Promise<void>;
  nonRetryable: (error: unknown) => boolean;
  dispose: () => Promise<void>;
}

const maxAttempts = 4;
const now = () => new Date().toISOString();
const nextExpiry = () => new Date(Date.now() + 90_000).toISOString();

// Preserve the current checkpoint rule. A broken result cannot abort a queue scan.
function hasCheckpoint(result: string) {
  try {
    return !!parseChatState(result).checkpoint;
  } catch {
    return false;
  }
}

export function createAssistantScheduler(db: DB, options: SchedulerOptions) {
  const concurrency = Math.max(1, Math.min(256, options.maxConcurrentJobs ?? 32));
  const active = new Map<string, { controller: AbortController; done: Promise<void> }>();
  const events = createAISessionEventStore(db);
  let stopping = false;
  let pumping: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let reconciling: Promise<unknown> | undefined;
  let lastContinuationCheck = 0;

  async function recoverExpired() {
    const expired = await db
      .selectFrom("ai_jobs")
      .select(["id", "lease", "result", "attempts", "cancelled", "session_id", "model_id"])
      .where("status", "=", "running")
      .where("lease_until", "<", now())
      .execute();
    for (const job of expired) {
      if (stopping) return;
      // Standalone MCP jobs can expire but are never dispatched as conversations.
      const retry =
        job.session_id &&
        job.model_id &&
        !job.cancelled &&
        job.attempts < maxAttempts &&
        hasCheckpoint(job.result);
      await transact(db, async (tx) => {
        const changed = await tx
          .updateTable("ai_jobs")
          .set({
            status: retry ? "queued" : "interrupted",
            error: retry ? "" : encodeSystemError({ code: "ai_worker_interrupted" }),
            lease: null,
            lease_until: null,
          })
          .where("id", "=", job.id)
          .where("lease", job.lease === null ? "is" : "=", job.lease)
          .where("status", "=", "running")
          .where("cancelled", "=", job.cancelled)
          .where("lease_until", "<", now())
          .executeTakeFirst();
        if (!changed.numUpdatedRows) return;
        // An expired call may have reached a provider. Only the winning recovery
        // may reconcile its reservations, before anyone claims the job again.
        await tx
          .updateTable("ai_calls")
          .set({ state: "pending" })
          .where("job_id", "=", job.id)
          .where("state", "=", "reserved")
          .execute();
      });
    }
  }

  async function renew(job: ConversationJob) {
    const current = await db
      .selectFrom("ai_jobs as j")
      .innerJoin("users as u", "u.id", "j.user_id")
      .select(["j.id", "j.user_id", "j.updated_at"])
      .where("j.id", "=", job.id)
      .where("j.lease", "=", job.lease)
      .where("j.status", "=", "running")
      .where("j.cancelled", "=", 0)
      .where("j.lease_until", ">=", now())
      .where("u.status", "=", "active")
      .executeTakeFirst();
    if (!current || (await aiJobIsIdle(db, current))) return false;
    await browserAssistantBoundary(db, job.session_id, job.id);
    const renewed = await db
      .updateTable("ai_jobs")
      .set({ lease_until: nextExpiry() })
      .where("id", "=", job.id)
      .where("lease", "=", job.lease)
      .where("status", "=", "running")
      .where("cancelled", "=", 0)
      .where("lease_until", ">=", now())
      .executeTakeFirst();
    return !!renewed.numUpdatedRows;
  }

  // Status is already committed. Reuse the event ID on a lost write or reply,
  // without retrying the turn or blocking the next notification.
  async function publish(event: Parameters<typeof events.append>[0]) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await events.append(event);
        return;
      } catch (error) {
        options.logger?.error({ eventId: event.id, attempt, error: String(error) }, "AI job event failed");
      }
    }
  }

  async function failAttempt(job: ConversationJob, signal: AbortSignal, error: unknown) {
    const displayError =
      error instanceof AppError ? systemErrorText(error) : encodeSystemError({ code: "ai_worker_failed" });
    const jobId = job.id,
      sessionId = job.session_id,
      attempt = job.attempts;
    options.logger?.error(
      {
        jobId,
        sessionId,
        attempt,
        status: (error as { status?: number })?.status,
        error: error instanceof AppError ? error.message : "后台 AI 工作流执行异常",
        cause: String(error instanceof Error ? error.stack || error.message : error),
      },
      "AI job failed",
    );

    const status = await transact(db, async (tx) => {
      await lockAIUser(tx, job.user_id);
      const current = await tx
        .selectFrom("ai_jobs")
        .select(["cancelled", "result"])
        .where("id", "=", jobId)
        .where("lease", "=", job.lease)
        .where("status", "=", "running")
        .where("lease_until", ">=", now())
        .executeTakeFirst();
      if (!current) return;

      const ready = !current.cancelled && hasCheckpoint(current.result);
      const restart = ready && stopping;
      const retry =
        ready &&
        !signal.aborted &&
        attempt < maxAttempts &&
        !options.nonRetryable(error) &&
        transientModelFailure(error);
      const next =
        restart || retry ? "queued" : current.cancelled || signal.aborted ? "cancelled" : "failed";
      const reason =
        next === "queued"
          ? ""
          : current.cancelled
            ? encodeSystemError({ code: "ai_task_stopped" })
            : signal.aborted
              ? encodeSystemError({ code: "ai_task_interrupted" })
              : error instanceof AppError
                ? displayError
                : error instanceof Error && "status" in error && error.status
                  ? error.message
                  : encodeSystemError({ code: "ai_task_failed" });
      const changed = await tx
        .updateTable("ai_jobs")
        .set({
          status: next,
          error: reason,
          lease: null,
          lease_until: null,
          // Planned restarts do not consume a transient-provider attempt.
          attempts: restart ? Math.max(0, attempt - 1) : attempt,
          updated_at: now(),
        })
        .where("id", "=", jobId)
        .where("lease", "=", job.lease)
        .where("status", "=", "running")
        .where("lease_until", ">=", now())
        .executeTakeFirst();
      if (changed.numUpdatedRows) return next;
    });
    if (!status) return;
    await publish({
      sessionId,
      id: `${jobId}:assistant:attempt:${attempt}:${status}`,
      type: "assistant/attempt",
      data: { jobId, attempt, status, error: displayError },
    });
    if (status !== "queued") {
      await publish({
        sessionId,
        id: `${jobId}:turn:end`,
        type: "turn/end",
        data: { jobId, status },
      });
    }
  }

  function start(job: ConversationJob) {
    const controller = new AbortController();
    let renewing: Promise<void> | undefined;
    const heartbeat = setInterval(() => {
      if (renewing || controller.signal.aborted) return;
      renewing = renew(job)
        .then((ok) => {
          if (!ok) controller.abort();
        })
        .catch(() => controller.abort())
        .finally(() => {
          renewing = undefined;
        });
    }, 10_000);
    heartbeat.unref();

    const done = Promise.resolve()
      .then(() => options.run(job, controller.signal))
      .catch((error) => failAttempt(job, controller.signal, error))
      .catch((error) => {
        options.logger?.error({ jobId: job.id, error: String(error) }, "AI failure handling failed");
      })
      .finally(async () => {
        clearInterval(heartbeat);
        await renewing;
        active.delete(job.id);
      });
    active.set(job.id, { controller, done });
  }

  async function dispatch() {
    await recoverExpired();
    if (stopping) return;
    const queued = await db
      .selectFrom("ai_jobs")
      .select(["id", "user_id", "session_id"])
      .where("status", "=", "queued")
      .where("cancelled", "=", 0)
      .where("session_id", "is not", null)
      .where("model_id", "is not", null)
      // Avoid a queue window filled by one busy conversation. The locked
      // check below is still authoritative when multiple hosts race.
      .where(
        "session_id",
        "not in",
        db
          .selectFrom("ai_jobs")
          .select("session_id")
          .where("status", "=", "running")
          .where("session_id", "is not", null),
      )
      .orderBy("created_at")
      .limit(concurrency * 2)
      .execute();
    for (const row of queued) {
      if (stopping || active.size >= concurrency) break;
      if (active.has(row.id)) continue;
      const job = await transact(db, async (tx) => {
        await lockAIUser(tx, row.user_id);
        const other = await tx
          .selectFrom("ai_jobs")
          .select("id")
          .where("session_id", "=", row.session_id)
          .where("status", "=", "running")
          .executeTakeFirst();
        if (other || stopping) return;
        return tx
          .updateTable("ai_jobs")
          .set({
            status: "running",
            lease: randomUUID(),
            updated_at: now(),
            lease_until: nextExpiry(),
            attempts: sql`attempts + 1`,
          })
          .where("id", "=", row.id)
          .where("status", "=", "queued")
          .where("cancelled", "=", 0)
          .returningAll()
          .executeTakeFirst();
      });
      if (!job) continue;
      requireConversationJob(job);
      if (stopping) {
        // The lease was acquired during close, before any execution or effects.
        await db
          .updateTable("ai_jobs")
          .set({
            status: sql`case when cancelled = 1 then 'cancelled' else 'queued' end`,
            attempts: job.attempts - 1,
            lease: null,
            lease_until: null,
          })
          .where("id", "=", job.id)
          .where("lease", "=", job.lease)
          .where("status", "=", "running")
          .execute();
        return;
      }
      start(job);
    }
  }

  async function pump() {
    if (stopping) return;
    if (!reconciling && Date.now() - lastContinuationCheck >= 2_000) {
      lastContinuationCheck = Date.now();
      reconciling = wakeAIContinuations(db)
        .catch((error) =>
          options.logger?.error({ error: String(error) }, "AI continuation reconciliation failed"),
        )
        .finally(() => {
          reconciling = undefined;
        });
    }
    if (pumping || active.size >= concurrency) return;
    pumping = dispatch().finally(() => {
      pumping = undefined;
    });
    await pumping;
  }

  const timer = setInterval(() => {
    void pump().catch((error) => options.logger?.error({ error: String(error) }, "AI scheduling failed"));
  }, 1_000);
  timer.unref();

  async function drain() {
    stopping = true;
    clearInterval(timer);
    await Promise.allSettled([reconciling, pumping]);
    for (const task of active.values()) task.controller.abort();
    await Promise.allSettled([...active.values()].map((task) => task.done));
    await options.dispose();
  }

  return {
    pump,
    cancel: (id: string, _reason?: string) => active.get(id)?.controller.abort(),
    close: () => (closing ??= drain()),
  };
}
