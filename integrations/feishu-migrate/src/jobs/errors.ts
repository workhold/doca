/** Stable error codes shared by worker, stores, routes and the report. */
export const ERROR_CODE = {
  CREDENTIALS_REQUIRED: "CREDENTIALS_REQUIRED",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  MIGRATION_ACTOR_CHANGED: "MIGRATION_ACTOR_CHANGED",
  TARGET_LIBRARY_UNSAFE: "TARGET_LIBRARY_UNSAFE",
  TARGET_CHANGED: "TARGET_CHANGED",
  TARGET_RESERVED: "TARGET_RESERVED",
  RECONCILIATION_REQUIRED: "RECONCILIATION_REQUIRED",
  WORKER_STOPPED: "WORKER_STOPPED",
  WORKER_PAUSED: "WORKER_PAUSED",
  LEASE_LOST: "LEASE_LOST",
  HISTORY_PERMISSION_MISSING: "HISTORY_PERMISSION_MISSING",
  UNSUPPORTED: "UNSUPPORTED",
  UNSUPPORTED_SOURCE: "UNSUPPORTED_SOURCE",
  ASSET_LIMIT: "ASSET_LIMIT",
  MIGRATION_FAILED: "MIGRATION_FAILED",
} as const;

export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];

/** Error carrying a stable code and an explicit retry decision. */
export class MigrationError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly options: { status?: number; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "MigrationError";
  }

  get status(): number | undefined {
    return this.options.status;
  }

  get retryable(): boolean {
    if (this.options.retryable !== undefined) return this.options.retryable;
    if (this.status === undefined) return false;
    return this.status === 408 || this.status === 429 || this.status >= 500;
  }
}
