const workspacePath = /^\/[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*\/?(?:\?[^#\x00-\x1f\x7f]*)?$/i;
const standaloneRoutes = new Set(["m", "auth", "s", "u", "browser-connect", "desktop-connect"]);

/** Only regular same-origin workspace routes can follow mobile ticket redemption. */
export function mobileWorkspacePath(path: string): string | null {
  if (!workspacePath.test(path) || /[\x00-\x1f\x7f]/.test(path)) return null;
  const first = path.slice(1).split(/[/?]/, 1)[0]!.toLowerCase();
  return standaloneRoutes.has(first) ? null : path;
}
