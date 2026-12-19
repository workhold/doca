import { mediaReferences } from "../convert/media.js";
import {
  MAX_ASSET_BYTES,
  type MigrationAssetInput,
} from "../doca/import-port.js";
import { CONFIG } from "../config.js";
import { sheetBytesToSnapshot } from "./xlsx.js";
import { MigrationInterruption } from "../jobs/state.js";
import { buildMigrationDocument } from "../pipeline.js";
import { mentionUserIds, withMentionNames } from "../convert/blocks.js";
import { appendMigrationFooter } from "../convert/footer.js";
import {
  embeddedSheetReferences,
  replaceEmbeddedSheetTables,
  sheetTableNode,
} from "../convert/embedded.js";
import { FeishuApiError, FeishuSheetExportError } from "./client.js";
import type { Materialize } from "../jobs/contracts.js";
import type { FeishuClient } from "./client.js";
import type { FeishuBlock } from "../types.js";

function originOf(sourceUrl: string | undefined): string | undefined {
  if (!sourceUrl) return undefined;
  try {
    return new URL(sourceUrl).origin;
  } catch {
    return undefined;
  }
}

function sheetTokenOf(block: FeishuBlock): string | undefined {
  const sheet = block["sheet"] as { token?: string; title?: string } | undefined;
  return sheet?.token;
}

function blockNoteUrl(
  block: FeishuBlock,
  sourceUrl: string | undefined,
): string | undefined {
  if (block.block_type === 18) {
    const bitable = block["bitable"] as { token?: string } | undefined;
    const origin = originOf(sourceUrl);
    if (bitable?.token && origin) return `${origin}/base/${bitable.token}`;
  }
  return sourceUrl;
}

export function feishuMaterializer(
  feishu: FeishuClient,
  maxAssetBytes: number,
): Materialize {
  return async (item) => {
    if (
      !["docx", "sheet"].includes(item.sourceObjectType) ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(item.sourceObjectToken)
    )
      throw new MigrationInterruption(
        "UNSUPPORTED_SOURCE",
        "仅支持飞书 Docx 文档或独立电子表格 token",
      );
    if (item.sourceObjectType === "sheet") {
      const wikiToken = /\/wiki\/([A-Za-z0-9_-]{1,200})/.exec(
        item.sourceUrl ?? "",
      )?.[1];
      let bytes: Uint8Array;
      try {
        bytes = await feishu.exportSheet(item.sourceObjectToken, wikiToken);
      } catch (error) {
        // Unsupported token/type errors are reported with the original URL;
        // export/parameter failures stay token-free (prefix only).
        if (error instanceof FeishuSheetExportError && error.unsupported)
          throw error.withSourceUrl(item.sourceUrl);
        throw error;
      }
      let snapshotResult: Awaited<ReturnType<typeof sheetBytesToSnapshot>>;
      try {
        snapshotResult = await sheetBytesToSnapshot(bytes);
      } catch (error) {
        if (error instanceof MigrationInterruption) throw error;
        throw new MigrationInterruption(
          "XLSX_INVALID",
          `飞书表格 xlsx 解析失败：${error instanceof Error ? error.message : "未知错误"}`,
        );
      }
      const { snapshot, commentCount } = snapshotResult;
      const snapshotBytes = Buffer.byteLength(
        JSON.stringify(snapshot),
        "utf8",
      );
      if (snapshotBytes > CONFIG.maxInitialImportBytes)
        throw new MigrationInterruption(
          "BODY_TOO_LARGE",
          `表格快照 ${snapshotBytes} 字节，超过初始导入上限 ${CONFIG.maxInitialImportBytes} 字节`,
        );
      if (snapshotBytes > CONFIG.maxImportBodyBytes)
        throw new MigrationInterruption(
          "BODY_TOO_LARGE",
          `表格快照 ${snapshotBytes} 字节，超过导入请求体上限 ${CONFIG.maxImportBodyBytes} 字节`,
        );
      return {
        title: item.sourceObjectTitle,
        format: "spreadsheet",
        content: snapshot,
        comments: [],
        stats: { tableCnt: 1, commentCnt: commentCount ?? 0 },
      };
    }
    const blocks = await feishu.listBlocks(item.sourceObjectToken);
    let comments: Awaited<ReturnType<FeishuClient["listComments"]>> = {
      whole: [],
      partial: [],
    };
    let commentLoadError: string | undefined;
    try {
      comments = await feishu.listComments(
        item.sourceObjectToken,
        item.sourceObjectType,
      );
    } catch (error) {
      // Comment history is optional; do not block the body when comment APIs
      // are unavailable. Record the omission in the footer notes.
      commentLoadError =
        error instanceof Error ? error.message : String(error);
    }
    const ids = new Set<string>(mentionUserIds(blocks));
    for (const comment of [...comments.whole, ...comments.partial]) {
      ids.add(comment.user_id);
      for (const reply of comment.reply_list?.replies ?? [])
        ids.add(reply.user_id);
    }
    let names: Record<string, string> = {};
    let missing: string[] = [];
    try {
      const resolved = await feishu.resolveNamesDetailed([...ids]);
      names = resolved.names;
      missing = resolved.missing;
    } catch {
      // Comment and mention names are best-effort. The document and comments
      // have already been read; a missing contact permission/token must not
      // block the body. Unresolved names use the existing placeholder.
      missing = [...ids];
    }
    const unsupportedLabels: Record<number, string> = {
      18: "多维表格",
      21: "流程图/UML",
      26: "内嵌网页",
      28: "小组件",
      29: "思维笔记",
      35: "任务",
      36: "OKR",
      37: "OKR",
      38: "OKR",
      39: "OKR",
      41: "Jira",
      42: "Wiki",
      44: "议程",
      45: "议程",
      46: "议程",
      47: "议程",
      48: "议程",
      51: "Wiki",
      999: "未支持块",
    };
    const seenNotes = new Set<string>();
    const blockNotes: { title: string; url?: string }[] = [];
    for (const block of blocks) {
      const label = unsupportedLabels[block.block_type];
      if (!label) continue;
      const url = blockNoteUrl(block, item.sourceUrl);
      const key = `${label}\u0000${url ?? ""}`;
      if (seenNotes.has(key)) continue;
      seenNotes.add(key);
      blockNotes.push({
        title: `文档内 ${label} 未迁移`,
        ...(url ? { url } : {}),
      });
    }
    const nameNote =
      missing.length > 0
        ? {
            title: `有 ${missing.length} 个飞书用户姓名未解析，已使用占位继续迁移`,
          }
        : undefined;
    const commentNote = commentLoadError
      ? { title: `飞书评论读取失败，评论未迁移：${commentLoadError}` }
      : comments.incompleteReplyThreads
        ? { title: `${comments.incompleteReplyThreads} 条飞书讨论的回复未能完整读取` }
        : undefined;
    const notes = [
      ...(item.notes ?? []),
      ...(nameNote ? [nameNote] : []),
      ...(commentNote ? [commentNote] : []),
      ...blockNotes,
    ];
    const converted = buildMigrationDocument({
      blocks: withMentionNames(blocks, names),
      comments,
      names,
      ...(item.sourceObjectTitle?.trim() &&
      item.sourceObjectTitle !== item.sourceObjectToken
        ? { fallbackTitle: item.sourceObjectTitle }
        : {}),
      ...(notes.length > 0 ? { notes } : {}),
    });
    const sheetTitles = new Map<string, string>();
    for (const block of blocks) {
      if (block.block_type !== 30) continue;
      const token = sheetTokenOf(block);
      const sheet = block["sheet"] as { title?: string } | undefined;
      if (token)
        sheetTitles.set(token, sheet?.title?.trim() || "内嵌电子表格");
    }
    const inlineTables = new Map<string, ReturnType<typeof sheetTableNode>>();
    const failedInlineSheets = new Map<string, string>();
    const inlineSheetNotes: { title: string }[] = [];
    for (const ref of embeddedSheetReferences(converted.document)) {
      const title = sheetTitles.get(ref.token) ?? "内嵌电子表格";
      try {
        const sheet = await feishu.getEmbeddedSheetTable(ref.token);
        inlineTables.set(
          ref.marker,
          sheetTableNode(sheet.values, sheet.merges),
        );
      } catch (error) {
        if (
          error instanceof FeishuApiError &&
          (error.status === 401 ||
            error.status === 429 ||
            (error.status ?? 0) >= 500)
        )
          throw error;
        const detail = error instanceof Error ? error.message : String(error);
        failedInlineSheets.set(
          ref.marker,
          `（内嵌电子表格「${title}」未迁移：${detail}）`,
        );
        const note = { title: `内嵌电子表格「${title}」未迁移` };
        notes.push(note);
        inlineSheetNotes.push(note);
      }
    }
    if (inlineTables.size > 0 || failedInlineSheets.size > 0)
      converted.document = replaceEmbeddedSheetTables(
        converted.document,
        inlineTables,
        failedInlineSheets,
      );
    appendMigrationFooter(converted.document, {
      sourceToken: item.sourceObjectToken,
      ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      migratedAt: new Date().toISOString(),
      notes,
    });
    const documentBytes = Buffer.byteLength(
      JSON.stringify(converted.document),
      "utf8",
    );
    if (documentBytes > CONFIG.maxInitialImportBytes)
      throw new MigrationInterruption(
        "BODY_TOO_LARGE",
        `追加页脚后文档 ${documentBytes} 字节，超过初始导入上限 ${CONFIG.maxInitialImportBytes} 字节，请拆分文档`,
      );
    if (documentBytes > CONFIG.maxImportBodyBytes)
      throw new MigrationInterruption(
        "BODY_TOO_LARGE",
        `追加页脚后文档 ${documentBytes} 字节，超过 Doca 的请求体上限 ${CONFIG.maxImportBodyBytes} 字节，请拆分飞书文档后重试`,
      );
    const fileTokens = [...mediaReferences(converted.document)]
      .filter((marker) => marker.startsWith("feishu-file:"))
      .map((marker) => marker.slice("feishu-file:".length));
    const fileNames = await feishu.getFileNames(fileTokens);
    const assets: MigrationAssetInput[] = [];
    const skippedAssets: {
      marker: string;
      name: string;
      reason: string;
    }[] = [];
    const skippedName = (
      kind: string,
      token: string,
    ): string =>
      kind === "feishu-file"
        ? fileNames[token] ?? "附件"
        : kind === "feishu-video"
          ? "视频"
          : kind === "feishu-board"
            ? "画板"
            : "图片";
    let remaining = 64 * 1024 * 1024;
    for (const marker of mediaReferences(converted.document)) {
      const [kind, token] = marker.split(":", 2) as [string, string];
      if (remaining < 1) {
        skippedAssets.push({
          marker,
          name: skippedName(kind, token),
          reason: "单篇文档素材总量超过 64 MiB",
        });
        continue;
      }
      const assetLimit =
        kind === "feishu-file"
          ? remaining
          : Math.min(maxAssetBytes || MAX_ASSET_BYTES, remaining);
      let downloaded;
      try {
        downloaded =
          kind === "feishu-board"
            ? await feishu.downloadBoard(token, assetLimit)
            : await feishu.downloadMedia(token, assetLimit);
      } catch (error) {
        if (error instanceof FeishuApiError && error.status === 413) {
          skippedAssets.push({
            marker,
            name: skippedName(kind, token),
            reason: "素材下载返回 413，可能是单篇素材超过 64 MiB 限制",
          });
          continue;
        }
        throw error;
      }
      remaining -= downloaded.bytes.byteLength;
      const extension = downloaded.contentType.includes("png")
        ? ".png"
        : downloaded.contentType.includes("jpeg")
          ? ".jpg"
          : downloaded.contentType.includes("pdf")
            ? ".pdf"
            : downloaded.contentType.includes("mp4")
              ? ".mp4"
              : downloaded.contentType.includes("webm")
                ? ".webm"
                : "";
      const originalName =
        kind === "feishu-file" ? fileNames[token] : undefined;
      assets.push({
        marker,
        name: originalName ?? `${kind}-${token.slice(0, 12)}${extension}`,
        mimeType: downloaded.contentType,
        bytes: downloaded.bytes,
      });
    }
    return {
      title: converted.title,
      format: "rich_text",
      content: converted.document,
      assets,
      ...(skippedAssets.length > 0 ? { skippedAssets } : {}),
      ...(inlineSheetNotes.length > 0 || blockNotes.length > 0 || commentNote || nameNote
        ? { notes: [...(nameNote ? [nameNote] : []), ...(commentNote ? [commentNote] : []), ...blockNotes, ...inlineSheetNotes] }
        : {}),
      comments: converted.comments,
      stats: {
        blockCnt: blocks.length,
        tableCnt:
          blocks.filter((block) => block.block_type === 31).length +
          inlineTables.size,
        imageCnt: assets.filter(
          (asset) => !asset.marker.startsWith("feishu-file:"),
        ).length,
        attachmentCnt: assets.filter((asset) =>
          asset.marker.startsWith("feishu-file:"),
        ).length,
        commentCnt: converted.commentCount,
        contentSize: Buffer.byteLength(JSON.stringify(converted.document)),
      },
    };
  };
}
