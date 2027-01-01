export * from "@core/modules/ai/progress-label.js";

/** Approval controls remain actionable while the job is waiting for a decision. */
export function aiApprovalActionDisabled(
  jobStatus: string,
  actionPending: boolean,
  anotherActionPending = false,
) {
  return (
    actionPending || anotherActionPending || jobStatus !== "awaiting_approval"
  );
}

type ApprovalLockJob = {
  id: string;
  progress?: {
    approvals?: readonly { id: string; state?: string }[];
  } | null;
};

/** Keep a per-card submission lock only while the server still reports it pending. */
export function reconcileApprovalActionLocks(
  locks: ReadonlySet<string>,
  jobs: readonly ApprovalLockJob[],
) {
  const pending = new Set(
    jobs.flatMap((job) =>
      (job.progress?.approvals ?? [])
        .filter((approval) => approval.state === "pending")
        .map((approval) => `${job.id}:${approval.id}`),
    ),
  );
  return new Set([...locks].filter((key) => pending.has(key)));
}
