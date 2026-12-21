export interface CreateJobInput {
  sourceObjectType: string;
  sourceObjectToken: string;
  sourceObjectTitle: string;
  sourceUrl?: string;
  sourceMode?: "single" | "children";
  includeChildren?: boolean;
  targetLibraryId: string;
  targetParentId?: string | null;
  scanSummary?: Record<string, unknown>;
  option: Record<string, unknown>;
  createdBy: string;
}

export interface UnsupportedNote {
  title: string;
  url?: string;
}

export interface CreateItemInput {
  sourceObjectToken: string;
  sourceObjectType: string;
  sourceObjectTitle: string;
  sourceUrl?: string;
  parentToken?: string | null;
  level?: number;
  itemType?: string;
  notes?: UnsupportedNote[];
}

export interface JobSummary {
  migrateJobId: string;
  sourceObjectType: string;
  sourceObjectToken: string;
  sourceObjectTitle: string;
  targetLibraryId: string;
  migrateJobStatus: string;
  totalItemCnt: number;
  succeededItemCnt: number;
  failedItemCnt: number;
  skippedItemCnt: number;
  createTime: string;
  version?: number;
  errorMessage?: string;
  scanTruncated?: boolean;
}

export const JOB_STATUS = {
  pending: "pending",
  running: "running",
  paused: "paused",
  blocked: "blocked",
  superseded: "superseded",
  done: "done",
  partial: "partial",
  failed: "failed",
} as const;

export const ITEM_STATUS = {
  queued: "queued",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
  skipped: "skipped",
} as const;

export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];
export type ItemStatus = (typeof ITEM_STATUS)[keyof typeof ITEM_STATUS];

import type { MigrationAssetInput } from "../doca/import-port.js";

export type MigrationItemStatus = ItemStatus;

export interface MigrationJob {
  migrateJobId: string;
  createdBy?: string;
  targetLibraryId: string;
  targetParentId?: string | null;
  maxRetries: number;
  status?: string;
  actorId?: string;
  sessionCredentialId?: string;
  /** Existing tasks may explicitly bind the creator's personal credentials. */
  personalCredentials?: boolean;
  /** New tasks read Feishu credentials bound to their target library. */
  credentialScope?: string;
  scanTruncated?: boolean;
  version?: number;
}

export interface MigrationItem {
  migrateItemId: string;
  migrateJobId: string;
  sourceObjectToken: string;
  sourceObjectType: string;
  sourceObjectTitle: string;
  status: MigrationItemStatus;
  retryCnt: number;
  lockTime?: string;
  resourceId?: string;
  sourceUrl?: string;
  parentToken?: string | null;
  level?: number;
  itemType?: string;
  notes?: UnsupportedNote[];
  errorCode?: string;
  errorMessage?: string;
  updateTime?: string;
  stats?: MigrationStats;
}

export interface MigrationMapping {
  sourceObjectToken: string;
  sourceObjectType: string;
  targetLibraryId: string;
  docaResourceId: string;
  migrateJobId?: string;
}

export interface MigrationCommentRecord {
  sourceObjectToken: string;
  migrateJobId: string;
  sourceCommentId: string;
  displayNo: number;
  isWhole: boolean;
  isSolved: boolean;
  solverOpenId?: string;
  authorOpenId: string;
  authorName?: string;
  quoteContent?: string;
  replyCnt: number;
  commentTime?: string;
}

export interface SkippedAsset {
  marker: string;
  name: string;
  reason: string;
}

export interface MigrationStats {
  blockCnt?: number;
  tableCnt?: number;
  imageCnt?: number;
  attachmentCnt?: number;
  commentCnt?: number;
  contentSize?: number;
}

export interface EmbeddedSheetInput {
  /** Placeholder link URL left in the document, e.g. feishu-sheet:<token>. */
  marker: string;
  token: string;
  title: string;
}

export interface MigrationMaterial {
  title: string;
  format: "rich_text" | "markdown" | "spreadsheet";
  content: unknown;
  assets?: readonly MigrationAssetInput[];
  embeddedSheets?: readonly EmbeddedSheetInput[];
  skippedAssets?: readonly SkippedAsset[];
  /** Completed with explicit notes (for example an inline sheet not migrated). */
  notes?: readonly UnsupportedNote[];
  comments?: readonly Omit<
    MigrationCommentRecord,
    "sourceObjectToken" | "migrateJobId"
  >[];
  stats?: MigrationStats;
}

export type Materialize = (item: MigrationItem) => Promise<MigrationMaterial>;

export interface MigrationStore {
  getJob(migrateJobId: string): Promise<MigrationJob | undefined>;
  listItems(migrateJobId: string): Promise<MigrationItem[]>;
  findMapping(
    sourceObjectToken: string,
    sourceObjectType: string,
    targetLibraryId: string,
  ): Promise<MigrationMapping | undefined>;
  saveMapping(mapping: MigrationMapping): Promise<void>;
  claimItem(
    migrateItemId: string,
    lockTime: string,
    lockTimeoutMs: number,
  ): Promise<boolean>;
  renewLock(migrateItemId: string, previousLockTime: string): Promise<boolean>;
  completeItem(
    migrateItemId: string,
    docaResourceId: string,
    stats: MigrationStats,
  ): Promise<void>;
  failItem(
    migrateItemId: string,
    errorCode: string,
    errorMessage: string,
    retryable: boolean,
    maxRetries: number,
  ): Promise<void>;
  saveComments(comments: readonly MigrationCommentRecord[]): Promise<void>;
}
