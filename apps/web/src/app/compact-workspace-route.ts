export const compactWorkspaceQuery = "from=dsh&layout=compact";

export function isCompactWorkspaceRoute(hash: string, search: string): boolean {
  const queryStart = hash.indexOf("?");
  const path = queryStart === -1 ? hash : hash.slice(0, queryStart);
  if (path !== "#/documents" && path !== "#/libraries") return false;
  const params = new URLSearchParams(queryStart === -1 ? "" : hash.slice(queryStart + 1));
  const display = params.has("from") || params.has("layout") ? params : new URLSearchParams(search);
  return display.get("from") === "dsh" && display.get("layout") === "compact";
}
