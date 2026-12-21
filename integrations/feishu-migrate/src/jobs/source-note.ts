import type { MigrationItem } from "./contracts.js";

function line(text: string): Record<string, unknown> {
  return {
    id: crypto.randomUUID(),
    type: "paragraph",
    children: [{ text }],
  };
}

/** One readable source index for all migrated tables in the same target directory. */
export function sourceIndexDocument(
  title: string,
  items: readonly MigrationItem[],
): unknown {
  const children: unknown[] = [
    {
      id: crypto.randomUUID(),
      type: "paragraph",
      title: "h1",
      children: [{ text: `出处：${title}`.slice(0, 160) }],
    },
    line("本目录下表迁移来源："),
  ];
  for (const item of items) {
    children.push({
      id: crypto.randomUUID(),
      type: "paragraph",
      title: "h2",
      children: [{ text: item.sourceObjectTitle }],
    });
    children.push(line(`飞书类型：${item.sourceObjectType}`));
    if (item.sourceUrl) {
      children.push({
        id: crypto.randomUUID(),
        type: "paragraph",
        children: [
          { text: "原链接：" },
          {
            id: crypto.randomUUID(),
            type: "link",
            url: item.sourceUrl,
            children: [{ text: item.sourceUrl }],
          },
        ],
      });
    }
  }
  children.push(line(`迁移时间：${new Date().toISOString()}`));
  return { schemaVersion: 2, children };
}
