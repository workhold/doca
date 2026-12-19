import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { projectExlsxWorkbook, type ExlsxRecoveryBundle } from "@smartdoca/sheet/model";
import {
  DocaImportError,
  MAX_ASSET_BYTES,
  type CreateDocumentInput,
  type ImportContentInput,
  type MigrationAssetInput,
  type MigrationImportPort,
} from "./import-port.js";

export interface DocaHttpClientOptions {
  baseUrl: string;
  sessionCookie: string;
  origin?: string;
  fetch?: typeof globalThis.fetch;
  maxRetries?: number;
  maxAssetBytes?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface CallOptions {
  /** Creating/importing a document is not idempotent; never retry blindly. */
  retry?: boolean;
}

type MigrationReadVersion = {
  value?: unknown;
  currentSeq?: number;
  surface?: {
    format?: string;
    baseline?: ExlsxRecoveryBundle["baseline"];
    update?: string;
  };
};

export class DocaHttpClient implements MigrationImportPort {
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly useNodeTransport: boolean;
  private readonly origin: string;
  private readonly maxRetries: number;
  private readonly maxAssetBytes: number;
  private readonly sleep: (ms: number) => Promise<void>;

  private readonly options: DocaHttpClientOptions;

  constructor(options: DocaHttpClientOptions) {
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.useNodeTransport = !options.fetch;
    this.origin = options.origin ?? new URL(options.baseUrl).origin;
    this.options = {
      ...options,
      baseUrl: options.baseUrl.endsWith("/")
        ? options.baseUrl
        : `${options.baseUrl}/`,
    };
    this.maxRetries = options.maxRetries ?? 3;
    this.maxAssetBytes = options.maxAssetBytes ?? MAX_ASSET_BYTES;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  private async nodeRequest(
    url: URL,
    init: RequestInit,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    let body: Buffer | string | undefined;
    if (init.body instanceof Blob) {
      body = Buffer.from(await init.body.arrayBuffer());
    } else if (typeof init.body === "string") {
      body = init.body;
    } else if (init.body instanceof URLSearchParams) {
      body = init.body.toString();
    } else if (init.body != null) {
      body = String(init.body);
    }
    if (body !== undefined && !headers.has("Content-Length"))
      headers.set("Content-Length", String(Buffer.byteLength(body)));
    const plainHeaders: Record<string, string> = {};
    headers.forEach((value, key) => {
      plainHeaders[key] = value;
    });
    return await new Promise<Response>((resolve, reject) => {
      const request = url.protocol === "https:" ? httpsRequest : httpRequest;
      const req = request(
        url,
        { method: init.method ?? "GET", headers: plainHeaders },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const status = res.statusCode ?? 500;
            const responseHeaders = new Headers();
            for (const [key, value] of Object.entries(res.headers)) {
              if (Array.isArray(value)) value.forEach((item) => responseHeaders.append(key, item));
              else if (value !== undefined) responseHeaders.set(key, value);
            }
            const payload = Buffer.concat(chunks);
            resolve(new Response(status === 204 || status === 304 ? null : payload, {
              status,
              headers: responseHeaders,
            }));
          });
        },
      );
      req.on("error", reject);
      if (init.signal) {
        if (init.signal.aborted) req.destroy(new Error("aborted"));
        else init.signal.addEventListener("abort", () => req.destroy(new Error("aborted")), { once: true });
      }
      if (body !== undefined) req.write(body);
      req.end();
    });
  }

  private async call(
    path: string,
    init: RequestInit = {},
    options: CallOptions = {},
  ): Promise<unknown> {
    const retry = options.retry ?? true;
    const headers = new Headers(init.headers);
    headers.set("Cookie", `doca_session=${this.options.sessionCookie}`);
    headers.set("Origin", this.origin);
    // Doca validates Host against DOCA_ORIGIN even on the internal HTTP port.
    headers.set("Host", new URL(this.origin).host);
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const target = new URL(path, this.options.baseUrl);
      const requestInit = {
        ...init,
        headers,
        signal: init.signal ?? AbortSignal.timeout(45_000),
      };
      const response = this.useNodeTransport
        ? await this.nodeRequest(target, requestInit)
        : await this.fetchImpl(target, { ...requestInit, redirect: "error" });
      if (
        retry &&
        (response.status === 429 || response.status >= 500) &&
        attempt < this.maxRetries
      ) {
        await response.body?.cancel().catch(() => {});
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new DocaImportError(
          `Doca请求失败（HTTP ${response.status}）`,
          response.status,
        );
      }
      return response.status === 204 ? undefined : response.json();
    }
    throw new DocaImportError(`Doca request failed: ${path}`, 503);
  }

  async sessionValid(): Promise<boolean> {
    try {
      const payload = (await this.call("bootstrap")) as { user?: unknown };
      return Boolean(payload?.user);
    } catch (error) {
      if (error instanceof DocaImportError && error.status === 401)
        return false;
      throw error;
    }
  }

  async migrationActor(): Promise<string | undefined> {
    try {
      const payload = (await this.call("bootstrap")) as {
        user?: { id?: string };
      };
      return payload.user?.id;
    } catch (error) {
      if (error instanceof DocaImportError && error.status === 401)
        return undefined;
      throw error;
    }
  }

  private async readVersion(resourceId: string): Promise<MigrationReadVersion> {
    const path = `resources/${encodeURIComponent(resourceId)}/versions`;
    const snapshot = (await this.call(
      path,
      { method: "POST" },
      { retry: false },
    )) as { id?: string };
    if (!snapshot.id) throw new DocaImportError("Doca未返回校验版本", 502);
    return await this.call(`${path}/${encodeURIComponent(snapshot.id)}`) as MigrationReadVersion;
  }

  async readBack(resourceId: string): Promise<unknown> {
    return (await this.readVersion(resourceId)).value;
  }
  /** Read a document's current content without creating a version snapshot. */
  async readContent(resourceId: string): Promise<unknown> {
    const payload = (await this.call(
      `resources/${encodeURIComponent(resourceId)}/content`,
    )) as { value?: unknown };
    if (payload.value === undefined)
      throw new DocaImportError("Doca未返回当前正文", 502);
    return payload.value;
  }



  async readSpreadsheetBack(resourceId: string): Promise<unknown> {
    const { surface, currentSeq } = await this.readVersion(resourceId);
    if (surface?.format !== "spreadsheet" || !surface.baseline || !surface.update)
      throw new DocaImportError("Doca未返回工作簿快照", 502);
    return projectExlsxWorkbook({
      baseline: surface.baseline,
      update: Buffer.from(surface.update, "base64"),
      checkpointSeq: currentSeq ?? 0,
    });
  }

  /**
   * Appends one plain comment to a migrated document. Used when an operator
   * accepts a target whose body could not be verified as complete.
   */
  async addComment(resourceId: string, text: string): Promise<void> {
    await this.call(
      `resources/${encodeURIComponent(resourceId)}/comments`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parentId: null,
          richBody: {
            version: 1,
            blocks: [
              { type: "paragraph", children: [{ type: "text", text }] },
            ],
          },
        }),
      },
      { retry: false },
    );
  }

  async currentUser(): Promise<{
    id: string;
    displayName: string;
    admin: boolean;
  } | null> {
    const payload = (await this.call("bootstrap")) as {
      user?: { id?: string; display_name?: string; admin?: boolean };
    };
    if (!payload.user?.id) return null;
    return {
      id: String(payload.user.id),
      displayName: String(payload.user.display_name ?? payload.user.id),
      admin: payload.user.admin === true,
    };
  }

  async listLibraries(
    query = "",
  ): Promise<
    { id: string; title: string; visibility?: string; accessMode?: string }[]
  > {
    const search = new URLSearchParams({
      kind: "library",
      scope: "libraries",
      ...(query ? { q: query } : {}),
    });
    const payload = (await this.call(`resources?${search.toString()}`)) as {
      items?: {
        id?: string;
        title?: string;
        visibility?: string;
        access_mode?: string;
      }[];
    };
    return (payload.items ?? [])
      .filter((item) => item.id && item.title)
      .map((item) => ({
        id: String(item.id),
        title: String(item.title),
        ...(item.visibility ? { visibility: item.visibility } : {}),
        ...(item.access_mode ? { accessMode: item.access_mode } : {}),
      }));
  }

  async listTree(libraryId: string): Promise<
    {
      id: string;
      title: string;
      kind?: string;
      parentId?: string | null;
      format?: string;
    }[]
  > {
    const search = new URLSearchParams({ libraryId, tree: "true" });
    const payload = (await this.call(`resources?${search.toString()}`)) as {
      items?: {
        id?: string;
        title?: string;
        kind?: string;
        parent_id?: string | null;
        format?: string;
      }[];
    };
    return (payload.items ?? [])
      .filter((item) => item.id && item.title)
      .map((item) => ({
        id: String(item.id),
        title: String(item.title),
        ...(item.kind ? { kind: item.kind } : {}),
        parentId: item.parent_id ?? null,
        ...(item.format ? { format: item.format } : {}),
      }));
  }

  async hasVisibleChildren(libraryId: string, parentId: string): Promise<boolean> {
    const search = new URLSearchParams({ libraryId, parentId, kind: "document" });
    const payload = (await this.call(`resources?${search}`)) as {
      items?: unknown[];
    };
    if (!Array.isArray(payload?.items))
      throw new DocaImportError("无法确认目标文档是否有子文档", 502);
    return payload.items.length > 0;
  }

  async confirmsTrashedDocument(id: string, libraryId: string, actorId: string): Promise<boolean> {
    try {
      const payload = (await this.call(
        `resources/${encodeURIComponent(id)}/trash-preview`,
        {},
        { retry: false },
      )) as { resource?: {
        id?: string;
        kind?: string;
        library_id?: string;
        owner_id?: string;
        deleted_at?: string | null;
      } };
      const resource = payload?.resource;
      return resource?.id === id && resource.kind === "document" &&
        resource.library_id === libraryId && resource.owner_id === actorId &&
        Boolean(resource.deleted_at);
    } catch (error) {
      if (error instanceof DocaImportError && [403, 404, 409].includes(error.status))
        return false;
      throw error;
    }
  }

  async getResource(resourceId: string): Promise<{
    kind?: string;
    format?: string;
    role?: string;
    ownerId?: string;
    accessState?: string;
    version?: number;
    title?: string;
    visibility?: string;
    accessMode?: string;
    libraryId?: string;
    parentId?: string | null;
  }> {
    const payload = (await this.call(
      `resources/${encodeURIComponent(resourceId)}`,
    )) as {
      resource?: {
        kind?: string;
        format?: string;
        role?: string;
        owner_id?: string;
        access_state?: string;
        version?: number;
        title?: string;
        visibility?: string;
        access_mode?: string;
        library_id?: string;
        parent_id?: string | null;
      };
    };
    const resource = payload.resource;
    return resource
      ? {
          kind: resource.kind,
          format: resource.format,
          role: resource.role,
          ownerId: resource.owner_id,
          accessState: resource.access_state,
          version: resource.version,
          title: resource.title,
          visibility: resource.visibility,
          accessMode: resource.access_mode,
          libraryId: resource.library_id,
          parentId: resource.parent_id ?? null,
        }
      : {};
  }

  async createDocument(
    input: CreateDocumentInput,
  ): Promise<{ resourceId: string }> {
    const created = (await this.call(
      "resources",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "document",
          format: input.format,
          title: input.title.slice(0, 160),
          libraryId: input.libraryId,
          ...(input.parentId ? { parentId: input.parentId } : {}),
          initialContent: input.initialContent,
        }),
      },
      { retry: false },
    )) as { id?: string };
    if (!created.id)
      throw new DocaImportError("Doca did not return a resource id", 500);
    return { resourceId: created.id };
  }

  private async uploadFileItem(
    resourceId: string,
    asset: MigrationAssetInput,
  ): Promise<string> {
    const query = new URLSearchParams({
      parentType: "document",
      parentId: resourceId,
      filename: asset.name.slice(0, 200),
    });
    const uploaded = (await this.call(
      `files/items?${query.toString()}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Blob([asset.bytes as BlobPart]),
      },
      { retry: false },
    )) as { id?: string };
    if (!uploaded.id)
      throw new DocaImportError("Doca did not return a file item id", 500);
    return uploaded.id;
  }

  async uploadAsset(
    resourceId: string,
    asset: MigrationAssetInput,
  ): Promise<{ kind: "asset" | "fileItem"; id: string }> {
    if (asset.bytes.byteLength > this.maxAssetBytes) {
      return {
        kind: "fileItem",
        id: await this.uploadFileItem(resourceId, asset),
      };
    }
    const query = new URLSearchParams({
      purpose: "attachment",
      filename: asset.name.slice(0, 200),
      resourceId,
    });
    let uploaded: { id?: string };
    try {
      uploaded = (await this.call(
        `assets?${query.toString()}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: new Blob([asset.bytes as BlobPart]),
        },
        { retry: false },
      )) as { id?: string };
    } catch (error) {
      if (error instanceof DocaImportError && error.status === 413) {
        return {
          kind: "fileItem",
          id: await this.uploadFileItem(resourceId, asset),
        };
      }
      throw error;
    }
    if (!uploaded.id)
      throw new DocaImportError("Doca did not return an asset id", 500);
    return { kind: "asset", id: uploaded.id };
  }

  async importContent(
    resourceId: string,
    input: ImportContentInput,
  ): Promise<void> {
    if (input.format === "markdown") {
      if (typeof input.content !== "string") {
        throw new DocaImportError(
          "markdown import requires string content",
          400,
        );
      }
      await this.call(
        `resources/${encodeURIComponent(resourceId)}/import-markdown-initial`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ markdown: input.content }),
        },
        { retry: false },
      );
      return;
    }
    if (input.content === undefined) {
      throw new DocaImportError("import requires content", 400);
    }
    await this.call(
      `resources/${encodeURIComponent(resourceId)}/import-initial`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initialContent: input.content }),
      },
      { retry: false },
    );
  }

  async trashDocument(resourceId: string, expectedVersion?: number): Promise<void> {
    const version = expectedVersion ?? (await this.getResource(resourceId)).version;
    if (typeof version !== "number") throw new DocaImportError("目标文档未返回版本号", 502);
    await this.call(`resources/${encodeURIComponent(resourceId)}/trash`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version }),
    }, { retry: false });
  }
}
