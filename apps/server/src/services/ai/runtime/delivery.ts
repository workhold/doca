import type { AcceptanceDecision } from "@doca/ai-host";
import type { ConversationJob } from "@core/modules/ai/execution.js";
import type { AIProgress } from "@core/modules/ai/progress.js";
import { lockAIUser, requireModel } from "@core/modules/ai/config.js";
import { checkJob, checkScope, type ToolContext } from "@core/workflows/ai-documents.js";
import { createAISessionEventStore, type DB } from "@db/index.js";
import { transact } from "@db/transactions.js";
import type { AICheckpoint } from "../checkpoint.js";
import type { ImageBatch } from "../image-batch.js";
import { verifyImageBatchAttemptScope } from "../image-batch-attempts.js";
import { ensureCommittedAnswers, type AIMemory } from "../memory.js";

export interface ReviewedEvidence {
  progress: AIProgress;
  checkpoint?: AICheckpoint;
  acceptanceResults: (AcceptanceDecision & { acceptanceId: string })[];
}

/** Kept by the host. Scope and actual reads never come from the answer text. */
export interface DeliveryScope {
  ctx: ToolContext;
  resources: Set<string>;
  imageBatch?: ImageBatch;
}

export async function deliverAnswer(
  db: DB,
  job: ConversationJob,
  signal: AbortSignal,
  scope: DeliveryScope,
  answer: string,
  { progress, checkpoint, acceptanceResults }: ReviewedEvidence,
  memory: AIMemory,
  logger?: { error(obj: unknown, message?: string): void },
) {
  const { ctx, imageBatch } = scope;
  await transact(db, async (tx) => {
    await lockAIUser(tx, job.user_id);
    signal.throwIfAborted();
    await checkJob(tx, ctx);
    await tx
      .selectFrom("ai_sessions")
      .select("id")
      .where("id", "=", job.session_id)
      .where("user_id", "=", job.user_id)
      .executeTakeFirstOrThrow();
    await requireModel(tx, job.user_id, job.model_id);
    if (imageBatch) await verifyImageBatchAttemptScope(tx, ctx, imageBatch);
    // Later edits do not invalidate the immutable snapshot used during review.
    for (const id of scope.resources) await checkScope(tx, { ...ctx, writable: false }, id);

    // The feed and completed result become visible together. No interaction
    // with the independent memory database is permitted inside this callback.
    const sessionEvents = createAISessionEventStore(tx);
    const occurrences = new Map<string, number>();
    for (const event of progress.events ?? []) {
      if (event.kind !== "tool") continue;
      // Providers can repeat a tool call ID across steps or after approval.
      // Preserve the first ID and distinguish later records deterministically.
      const ordinal = (occurrences.get(event.id) ?? 0) + 1;
      occurrences.set(event.id, ordinal);
      const suffix = ordinal === 1 ? "" : `:${ordinal}`;
      await sessionEvents.append({
        sessionId: job.session_id,
        id: `${job.id}:tool:${event.id}:call${suffix}`,
        type: "tool/call",
        data: {
          jobId: job.id,
          callId: event.id,
          code: event.code,
          params: event.data,
        },
      });
      await sessionEvents.append({
        sessionId: job.session_id,
        id: `${job.id}:tool:${event.id}:result${suffix}`,
        type: "tool/result",
        data: {
          jobId: job.id,
          callId: event.id,
          status: event.status,
          code: event.code,
          params: event.data,
        },
      });
    }
    await sessionEvents.append({
      sessionId: job.session_id,
      id: `${job.id}:assistant:message`,
      type: "assistant/message",
      data: { jobId: job.id, messageId: `${job.id}-answer`, text: answer },
    });
    if (acceptanceResults.length) {
      for (const result of acceptanceResults)
        await sessionEvents.append({
          sessionId: job.session_id,
          id: `${job.id}:acceptance:${result.acceptanceId}`,
          type: "acceptance/result",
          data: {
            jobId: job.id,
            acceptanceId: result.acceptanceId,
            verdict: result.verdict,
            ...(result.evidence === undefined ? {} : { evidence: result.evidence }),
          },
        });
    } else
      await sessionEvents.append({
        sessionId: job.session_id,
        id: `${job.id}:acceptance:result`,
        type: "acceptance/result",
        data: { jobId: job.id, accepted: true },
      });
    await sessionEvents.append({
      sessionId: job.session_id,
      id: `${job.id}:turn:end`,
      type: "turn/end",
      data: { jobId: job.id, status: "completed" },
    });
    signal.throwIfAborted();
    const updated = await tx
      .updateTable("ai_jobs")
      .set({
        status: "completed",
        result: JSON.stringify({ messageId: job.id + "-answer", progress, checkpoint }),
        lease: null,
        lease_until: null,
        updated_at: new Date().toISOString(),
      })
      .where("id", "=", job.id)
      .where("user_id", "=", job.user_id)
      .where("session_id", "=", job.session_id)
      .where("model_id", "=", job.model_id)
      .where("lease", "=", job.lease)
      .where("status", "=", "running")
      .where("cancelled", "=", 0)
      .where("lease_until", ">=", new Date().toISOString())
      .executeTakeFirst();
    if (!updated.numUpdatedRows) throw new DOMException("Aborted", "AbortError");
  });

  try {
    await ensureCommittedAnswers(db, memory, job.user_id, job.session_id, job.id);
  } catch (error) {
    // A subsequent authorized read repairs this projection by ID. The provider
    // must never be called again because the history store was unavailable.
    logger?.error({ jobId: job.id, error: String(error) }, "AI answer projection pending");
  }
}
