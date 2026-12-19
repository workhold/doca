import { MigrationInterruption } from "../jobs/state.js";
import type { FeishuBlock } from "../types.js";

function incomplete(message: string): never {
  throw new MigrationInterruption("FEISHU_BLOCKS_INCOMPLETE", message);
}

/** Validate source references before missing nodes can turn into empty content. */
export function assertFeishuBlockIntegrity(blocks: readonly FeishuBlock[]): void {
  const byId = new Map<string, FeishuBlock>();
  let root: FeishuBlock | undefined;
  for (const block of blocks) {
    if (!block?.block_id || byId.has(block.block_id))
      incomplete("飞书正文返回了缺少 ID 或重复的正文块，请重新读取");
    byId.set(block.block_id, block);
    if (block.block_type === 1) {
      if (root) incomplete("飞书正文返回了多个根块，请重新读取");
      root = block;
    }
  }
  if (!root) incomplete("飞书文档缺少根 block（page）");

  const active = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string, depth: number) {
    if (active.has(id) || depth > 256)
      incomplete("飞书正文块引用存在循环或嵌套过深");
    if (visited.has(id)) return;
    const block = byId.get(id);
    if (!block) incomplete("飞书正文或普通表格缺少引用的内容块，请重新读取");
    active.add(id);
    const children = block.children ?? [];
    if (!Array.isArray(children)) incomplete("飞书正文块的子块列表无效");
    if (block.block_type === 30) {
      const sheet = block.sheet as { token?: unknown } | undefined;
      if (typeof sheet?.token !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(sheet.token))
        incomplete("飞书正文内的电子表格缺少有效的来源标识");
    }
    if (block.block_type === 31) {
      const table = block.table as {
        cells?: string[];
        property?: { column_size?: number; row_size?: number };
      } | undefined;
      const cells = table?.cells ?? children;
      const columns = table?.property?.column_size ?? 0;
      const rows = table?.property?.row_size;
      if (!Number.isSafeInteger(columns) || columns <= 0 || !Array.isArray(cells) || cells.length === 0 ||
          cells.length % columns !== 0 || new Set(cells).size !== cells.length ||
          (rows !== undefined && (!Number.isSafeInteger(rows) || rows <= 0 || rows !== cells.length / columns)))
        incomplete("飞书普通表格的行列数与返回的单元格数量不一致");
      for (const cell of cells) {
        if (byId.get(cell)?.block_type !== 32)
          incomplete("飞书普通表格缺少单元格内容块，请重新读取");
        visit(cell, depth + 1);
      }
    }
    for (const child of children) visit(child, depth + 1);
    active.delete(id);
    visited.add(id);
  }
  visit(root.block_id, 0);
}
