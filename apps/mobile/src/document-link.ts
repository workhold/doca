const documentHash = /^#\/(?:m\/)?r\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\?([^#]*))?$/i;
const shareHash = /^#\/s\/([A-Za-z0-9_-]{43})$/;
const ticketHash = /^#\/tickets\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

type DocumentLink =
  | { type: "document"; id: string; find?: string }
  | { type: "share"; token: string }
  | { type: "folder-share"; token: string }
  | { type: "ticket"; id: string }
  | { type: "invalid" }
  | { type: "otherServer" };

export function parseDocumentLink(value: string, origin: string): DocumentLink {
  try {
    const base = new URL(`${origin}/`);
    const link = new URL(value.trim(), base);
    if (!/^https?:$/.test(link.protocol) || link.username || link.password)
      return { type: "invalid" };
    if (link.origin !== base.origin) return { type: "otherServer" };
    if (link.pathname !== base.pathname) return { type: "invalid" };
    const document = documentHash.exec(link.hash);
    if (document) {
      const find = new URLSearchParams(document[2]).get("find")?.trim();
      return { type: "document", id: document[1]!.toLowerCase(), ...(find ? { find } : {}) };
    }
    const share = shareHash.exec(link.hash);
    if (share) return { type: "share", token: share[1]! };
    const ticket = ticketHash.exec(link.hash);
    if (ticket) return { type: "ticket", id: ticket[1]!.toLowerCase() };
    const folder = /^#\/shared-files\/join\?([^#]+)$/.exec(link.hash);
    const token = folder ? new URLSearchParams(folder[1]).get("token") : null;
    if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) return { type: "folder-share", token };
  } catch {
    return { type: "invalid" };
  }
  return { type: "invalid" };
}
