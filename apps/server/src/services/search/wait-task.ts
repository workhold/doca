import { safeEmbeddingError } from "../../routes/search-embeddings.js";

export async function waitForSearchTask(
  task: { taskUid: number },
  request: (path: string) => Promise<any>,
  stopping: () => boolean,
) {
  // An accepted task may remain queued behind long embedding batches.
  // Keep waiting for its terminal status instead of abandoning it and
  // resubmitting or deleting an index that Meilisearch is still preparing.
  const startedAt = Date.now();
  let lastBatchCheck = 0;
  let batchError = "";
  for (;;) {
    if (stopping()) throw new Error("服务正在停止");
    const result = await request(`/tasks/${task.taskUid}`);
    if (result.status === "succeeded") return;
    if (result.status === "failed" || result.status === "canceled") {
      const reason =
        result.error?.message ||
        result.error?.code ||
        result.error?.link ||
        batchError ||
        "未提供具体原因";
      throw new Error(
        `搜索索引任务${result.status === "canceled" ? "已取消" : "失败"}：${safeEmbeddingError(String(reason)).slice(0, 500)}`,
      );
    }
    // lastError describes an embedder attempt, not the task's final status.
    // Meilisearch retries internally while processing. Keep the diagnostic
    // for a terminal failure, but do not resubmit work still processing.
    if (result.batchUid != null && Date.now() - lastBatchCheck >= 1000) {
      lastBatchCheck = Date.now();
      try {
        const batch = await request(`/batches/${result.batchUid}`);
        const reason = batch.stats?.embedderRequests?.lastError;
        if (typeof reason === "string" && reason.trim())
          batchError = safeEmbeddingError(reason).slice(0, 500);
      } catch {
        // Optional batch diagnostics do not determine task completion.
      }
    }
    await new Promise((r) =>
      setTimeout(r, Date.now() - startedAt >= 30000 ? 1000 : 250),
    );
  }
}
