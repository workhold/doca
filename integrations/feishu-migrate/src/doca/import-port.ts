/** Doca write port; the plugin uses HTTP with a dedicated migration account. */

export interface MigrationAssetInput {
  /** Placeholder that appears in the converted content, e.g. feishu-media:tok. */
  marker: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface CreateDocumentInput {
  format: "rich_text" | "markdown" | "spreadsheet";
  title: string;
  libraryId: string;
  parentId?: string | null;
  initialContent?: unknown;
}

export interface ImportContentInput {
  format: "rich_text" | "markdown" | "spreadsheet";
  content: unknown;
}

export interface UploadedAsset {
  kind: "asset" | "fileItem";
  id: string;
}

export interface MigrationImportPort {
  createDocument(input: CreateDocumentInput): Promise<{ resourceId: string }>;
  uploadAsset(
    resourceId: string,
    asset: MigrationAssetInput,
  ): Promise<UploadedAsset>;
  importContent(resourceId: string, input: ImportContentInput): Promise<void>;
  trashDocument(resourceId: string): Promise<void>;
}

export class DocaImportError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "DocaImportError";
  }
}

export const MAX_ASSET_BYTES = 20 * 1024 * 1024;

/** Replaces attachment/image nodes for >20 MiB files with a download link paragraph. */
export function linkifyFileItems(
  content: unknown,
  links: ReadonlyMap<string, { url: string; label: string }>,
): unknown {
  if (links.size === 0) return content;
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    const path = typeof node.path === "string" ? node.path : undefined;
    const link = path ? links.get(path) : undefined;
    if (
      link &&
      (node.type === "attachment" ||
        node.type === "image" ||
        node.type === "video")
    ) {
      // `link` is inline in the Doca editor; a block-level link renders empty.
      return {
        id: crypto.randomUUID(),
        type: "paragraph",
        children: [
          { text: `${link.label}：` },
          {
            id: crypto.randomUUID(),
            type: "link",
            url: link.url,
            children: [{ text: link.url }],
          },
        ],
      };
    }
    return Object.fromEntries(
      Object.entries(node).map(([key, child]) => [key, visit(child)]),
    );
  };
  return visit(content);
}

/** Replaces asset markers inside serialized content without mutating it. */
export function replaceAssetMarkers(
  content: unknown,
  replacements: ReadonlyMap<string, string>,
): unknown {
  if (replacements.size === 0) return content;
  const visit = (value: unknown): unknown => {
    if (typeof value === "string") return replacements.get(value) ?? value;
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, visit(child)]),
      );
    }
    return value;
  };
  return visit(content);
}
