import { isLocale, type MessageKey } from "@doca/i18n";
import { loadSession, removeAccount, type Session } from "./session";
import { apiErrorMessage } from "./system-errors";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string, readonly messageKey?: MessageKey) {
    super(message);
    this.status = status;
  }
}

export function isAccessDenied(error: Error | null) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

type Options = {
  method?: string;
  body?: unknown;
  session?: Session | null;
  raw?: BodyInit;
  contentType?: string;
  signal?: AbortSignal;
};

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const session = options.session === undefined ? await loadSession() : options.session;
  if (!session) throw new ApiError(401, "请先登录");
  const headers: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${session.token}`,
    // The authenticated logout route can report a revoked session even when no bearer is accepted.
    ...(path === "/auth/logout" ? { origin: session.origin } : {}),
  };
  let body: BodyInit | undefined;
  if (options.raw !== undefined) {
    body = options.raw;
    if (options.contentType) headers["content-type"] = options.contentType;
  } else if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(session.origin + "/api/v1" + path, {
    method: options.method ?? (body ? "POST" : "GET"),
    headers,
    body,
    signal: options.signal,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (response.status === 401 && await removeAccount(session.origin, session.token)) {
    onUnauthorized?.();
  }
  if (!response.ok) throw new ApiError(response.status, apiErrorMessage(data.message ?? "请求失败"));
  return data as T;
}

export async function readSiteLocale(origin: string, signal?: AbortSignal) {
  const response = await fetch(origin + "/api/v1/bootstrap", {
    headers: { accept: "application/json" },
    credentials: "omit",
    signal,
  });
  const data: { defaultLocale?: unknown } | null = response.ok ? await response.json() : null;
  if (!isLocale(data?.defaultLocale)) throw new Error("Site default language is unavailable");
  return data.defaultLocale;
}

export async function login(origin: string, loginName: string, password: string, android = false) {
  const response = await fetch(origin + "/api/v1/auth/login", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-doca-client": "mobile",
      ...(android ? { "x-doca-client-platform": "android" } : {}),
    },
    body: JSON.stringify({ login: loginName, password }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new ApiError(response.status, typeof data.message === "string" ? data.message : "");
  }
  if (data.status === "pending") throw new ApiError(403, "", "login.pendingReview");
  if (!data.sessionToken) throw new ApiError(500, "", "common.failed");
  return {
    token: String(data.sessionToken),
    name: String(data.user?.display_name ?? loginName),
  };
}

export async function submitQrLogin(account: Session, code: string, action: "scan" | "confirm") {
  const response = await fetch(`${account.origin}/api/v1/auth/qr/${code}/${action}`, {
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${account.token}`,
    },
  });
  // A server from before the scan endpoint can still accept explicit confirmation.
  if (action === "scan" && response.status === 404) return;
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(response.status, typeof data.message === "string" ? apiErrorMessage(data.message) : "");
  }
}

export function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const value = (Math.random() * 16) | 0;
    return (char === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}

export type Resource = {
  id: string;
  kind: "document" | "library";
  format: "rich_text" | "spreadsheet" | "presentation" | "markdown" | "canvas";
  title: string;
  version: number;
  role: string;
  access_state?: "private" | "collaborative" | "public";
  updated_at: string;
  visited_at?: string | null;
  library_id: string | null;
  inLibrary?: boolean;
  libraryName?: string | null;
  parent_id: string | null;
  cover_asset_id?: string | null;
};
