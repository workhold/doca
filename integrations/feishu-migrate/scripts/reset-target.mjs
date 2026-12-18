#!/usr/bin/env node
/**
 * Resets failed migration items through the plugin admin API.
 *
 * The plugin moves unfinished targets to the trash and clears their
 * checkpoints before requeuing. The script uses the admin API only.
 */
import { pathToFileURL } from "node:url";

export const DEFAULT_BASE_URL =
  "http://127.0.0.1:39120/api/v1/plugins/doca.feishu-migrate";

function assertCookie(cookie) {
  if (!cookie) throw new Error("缺少 --cookie <doca_session>");
  if (!/^[A-Za-z0-9_.~-]{1,4096}$/.test(cookie))
    throw new Error("--cookie 只能传 doca_session 的值，不要带 Cookie 头或分号");
}

export function parseResetArgs(argv) {
  const args = { itemIds: [], dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--"))
        throw new Error(`${arg} 缺少值`);
      index += 1;
      return next;
    };
    if (arg === "--base") args.baseUrl = value();
    else if (arg === "--cookie") args.cookie = value();
    else if (arg === "--job") args.jobId = value();
    else if (arg === "--item") args.itemIds.push(value());
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`未知参数 ${arg}`);
  }
  return args;
}

/**
 * @param {{
 *   baseUrl?: string,
 *   cookie: string,
 *   jobId: string,
 *   itemIds?: readonly string[],
 *   dryRun?: boolean,
 *   fetchImpl?: typeof fetch,
 *   log?: (line: string) => void,
 * }} options
 */
export async function resetTarget(options) {
  const {
    baseUrl = DEFAULT_BASE_URL,
    cookie,
    jobId,
    itemIds = [],
    dryRun = false,
    fetchImpl = globalThis.fetch,
    log = () => {},
  } = options ?? {};
  if (!jobId) throw new Error("缺少 --job <migrateJobId>");
  assertCookie(cookie);
  const root = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const call = async (path, init = {}) => {
    const response = await fetchImpl(new URL(path, root), {
      ...init,
      headers: {
        Cookie: `doca_session=${cookie}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    const text = await response.text();
    let body;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = text;
    }
    if (!response.ok) {
      const message =
        body && typeof body === "object" && body.message
          ? `：${body.message}`
          : "";
      throw new Error(
        `${init.method ?? "GET"} ${path} -> HTTP ${response.status}${message}`,
      );
    }
    return body;
  };

  const payload = await call(`jobs/${encodeURIComponent(jobId)}/items`);
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const wanted = new Set(itemIds);
  const targets = items.filter((item) =>
    wanted.size > 0
      ? wanted.has(item.migrateItemId)
      : item.status === "failed",
  );
  if (targets.length === 0) {
    return {
      jobId,
      reset: [],
      retried: false,
      message: "没有需要清理的失败条目",
    };
  }

  const reset = [];
  for (const item of targets) {
    log(
      `reset ${item.migrateItemId} ${item.sourceObjectTitle ?? item.sourceObjectToken ?? ""}`.trim(),
    );
    if (!dryRun)
      await call(
        `jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(item.migrateItemId)}/reset-target`,
        { method: "POST" },
      );
    reset.push(item.migrateItemId);
  }
  if (!dryRun)
    await call(`jobs/${encodeURIComponent(jobId)}/retry-failed`, {
      method: "POST",
    });
  return { jobId, reset, retried: !dryRun, message: "" };
}

function usage() {
  return [
    "用法：",
    "  node scripts/reset-target.mjs --cookie <doca_session> --job <migrateJobId> [--base <url>] [--item <itemId> ...] [--dry-run]",
    "",
    "默认清理任务下所有 failed 条目；--item 可指定条目。",
    "流程：POST reset-target（删除旧目标文档、清检查点与来源映射）→ POST retry-failed。",
    "不要直接修改 Doca 的 Yjs 快照或插件表。",
  ].join("\n");
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    const args = parseResetArgs(process.argv.slice(2));
    if (args.help || !args.cookie || !args.jobId) {
      console.log(usage());
      process.exitCode = args.help ? 0 : 2;
    } else {
      const result = await resetTarget({
        ...args,
        log: (line) => console.log(line),
      });
      console.log(JSON.stringify(result, null, 2));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
