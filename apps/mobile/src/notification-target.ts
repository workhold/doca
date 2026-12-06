import { parseDocumentLink } from "./document-link";

const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const uuidPattern = new RegExp(`^${uuid}$`, "i");
const bookPath = new RegExp(`^/knowledge-books/${uuid}(?:\\?task=[1-9][0-9]*)?$`, "i");

export type NoticeReference = {
  id: string;
  type: string;
  resource_id: string | null;
  ticket_id?: string | null;
  comment_id?: string | null;
  href?: string;
};

type NoticeTarget =
  | { kind: "ticket"; id?: string }
  | { kind: "document"; id: string; find?: string }
  | { kind: "workspace"; path: string };

function documentTarget(id: string, comment: string | null | undefined, find?: string): NoticeTarget {
  return comment && uuidPattern.test(comment)
    ? { kind: "workspace", path: `/r/${id}?${new URLSearchParams({ comment })}` }
    : { kind: "document", id, find };
}

export function mobileNotificationTarget(notice: NoticeReference, origin: string): NoticeTarget | null {
  if (notice.ticket_id && uuidPattern.test(notice.ticket_id)) return { kind: "ticket", id: notice.ticket_id };
  if (notice.href) {
    try {
      const base = new URL(`${origin}/`);
      const url = new URL(notice.href, base);
      if (url.origin !== base.origin || url.username || url.password) return null;
      if (notice.type === "plugin.notification" && uuidPattern.test(notice.id) &&
          url.pathname === new URL(`api/v1/notifications/${notice.id}/open`, base).pathname && !url.search && !url.hash) {
        return { kind: "workspace", path: `/notifications/open/${notice.id}` };
      }
      if (url.pathname !== base.pathname) return null;
      const path = url.hash.slice(1);
      if (bookPath.test(path)) return { kind: "workspace", path };
      if (path === "/tickets") return { kind: "ticket" };
      const link = parseDocumentLink(notice.href, origin);
      if (link.type === "ticket") return { kind: "ticket", id: link.id };
      if (link.type === "document") {
        const comment = new URLSearchParams(path.split("?", 2)[1]).get("comment") ?? notice.comment_id;
        return documentTarget(link.id, comment, link.find);
      }
    } catch { return null; }
    return null;
  }
  if (notice.type === "resource.invited" || notice.type.startsWith("access.")) return { kind: "ticket" };
  if (!notice.resource_id || !uuidPattern.test(notice.resource_id)) return null;
  if (notice.type.startsWith("knowledge_book.")) {
    return { kind: "workspace", path: `/knowledge-books/${notice.resource_id}` };
  }
  return documentTarget(notice.resource_id, notice.comment_id);
}
