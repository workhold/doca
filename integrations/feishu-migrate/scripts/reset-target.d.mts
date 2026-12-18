export interface ResetTargetOptions {
  baseUrl?: string;
  cookie: string;
  jobId: string;
  itemIds?: readonly string[];
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export interface ResetTargetResult {
  jobId: string;
  reset: string[];
  retried: boolean;
  message: string;
}

export interface ResetArgs {
  baseUrl?: string;
  cookie?: string;
  jobId?: string;
  itemIds: string[];
  dryRun: boolean;
  help: boolean;
}

export const DEFAULT_BASE_URL: string;
export function parseResetArgs(argv: string[]): ResetArgs;
export function resetTarget(
  options: ResetTargetOptions,
): Promise<ResetTargetResult>;
