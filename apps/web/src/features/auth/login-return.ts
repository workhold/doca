import { compactWorkspaceQuery, isCompactWorkspaceListRoute, isCompactWorkspaceRoute } from "../../app/compact-workspace-route.js";

const key = "doca.login-document";

export function isDocumentLocation(hash: string): boolean {
  return /^#\/(?:m\/)?r\/[a-f0-9-]{36}(?:\?[^#]*)?$/i.test(hash)
    || isCompactWorkspaceRoute(hash, "");
}

/**
 * Where sign-in returns: the hash itself when it is a document location, otherwise the
 * marker-bearing list route when a compact tab lost its session on a marker-less list
 * route, otherwise nothing (the default home applies).
 */
export function loginReturnLocation(hash: string, compactSticky: boolean): string | null {
  if (isDocumentLocation(hash)) return hash;
  if (!compactSticky) return null;
  const queryStart = hash.indexOf("?");
  const path = queryStart === -1 ? hash : hash.slice(0, queryStart);
  if (!isCompactWorkspaceListRoute(path)) return null;
  const params = new URLSearchParams(queryStart === -1 ? "" : hash.slice(queryStart + 1));
  if (params.has("from") || params.has("layout")) return null;
  for (const [name, value] of new URLSearchParams(compactWorkspaceQuery)) params.set(name, value);
  return `${path}?${params}`;
}

export function rememberLoginDocument(hash: string) {
  if (!isDocumentLocation(hash)) return;
  try {
    sessionStorage.setItem(key, hash);
  } catch {}
}

export function takeLoginDocument(): string | null {
  try {
    const hash = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return hash && isDocumentLocation(hash) ? hash : null;
  } catch {
    return null;
  }
}

export const shareTokenFromHash = (value: string) =>
  /^#\/s\/([A-Za-z0-9_-]{43})$/.exec(value)?.[1] ?? null;
export const rememberedShareToken = () => {
  const current = shareTokenFromHash(location.hash);
  if (current) {
    try { sessionStorage.setItem("doca.pending-share-token", current); } catch {}
    return current;
  }
  try { return sessionStorage.getItem("doca.pending-share-token"); } catch { return null; }
};
