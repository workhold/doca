/** Import limits from the official Doca 0.3.25 host contract. */
const positive = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const videoMode = (value: string | undefined): "video" | "attachment" =>
  value?.trim() === "attachment" ? "attachment" : "video";

/** Rejects invalid IANA names so Intl never throws while rendering a footer. */
const timeZone = (value: string | undefined): string => {
  const candidate = value?.trim();
  if (!candidate) return "Asia/Shanghai";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "Asia/Shanghai";
  }
};

export const CONFIG = {
  maxInitialImportBytes: 768 * 1024,
  maxImportBodyBytes: 4 * 1024 * 1024,
  maxAssetBytes: positive(process.env.DOCA_MAX_ASSET_BYTES, 100 * 1024 * 1024),
  maxDownloadBytes: 200 * 1024 * 1024,
  /** Admission estimate for large Feishu XLSX exports (parser default is 256 MiB). */
  xlsxMaxEstimatedMemoryBytes: positive(
    process.env.DOCA_FEISHU_XLSX_MAX_MEMORY_BYTES,
    2048 * 1024 * 1024,
  ),
  itemLeaseMs: 120_000,
  heartbeatMs: 25_000,
  /** Reuse target-library/document permission checks for this short window. */
  permissionCacheMs: positive(process.env.DOCA_FEISHU_PERMISSION_CACHE_MS, 5_000),
  /** Wall-clock budget one job may hold a worker pass before yielding to the next job. */
  passBudgetMs: positive(process.env.DOCA_FEISHU_PASS_BUDGET_MS, 30_000),
  activeJobsPerTick: 20,
  /** Feishu wiki child lookups fetched concurrently while scanning a source. */
  scanConcurrency: Math.max(
    1,
    Math.min(16, positive(process.env.DOCA_FEISHU_SCAN_CONCURRENCY, 8)),
  ),
  /** Bounded item-level concurrency inside one job; parent/child stay ordered. */
  itemConcurrency: Math.max(
    1,
    Math.min(8, positive(process.env.DOCA_FEISHU_ITEM_CONCURRENCY, 2)),
  ),
  /** Display time zone for migration notices; timestamps stay UTC in storage. */
  migrationTimeZone: timeZone(process.env.DOCA_MIGRATION_TIME_ZONE),
  /** Some hosts cannot render video in rich text; attachment is the fallback. */
  videoMode: videoMode(process.env.DOCA_FEISHU_VIDEO_MODE),
} as const;
