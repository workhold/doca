export * from "@core/modules/ai/progress-label.js";

/** Approval controls remain actionable while the job is waiting for a decision. */
export function aiApprovalActionDisabled(
  jobStatus: string,
  actionPending: boolean,
) {
  return actionPending || jobStatus !== "awaiting_approval";
}
