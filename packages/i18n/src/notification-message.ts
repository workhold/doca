import type { MessageKey } from "./catalogs/en";

const notificationKeys: Record<string, MessageKey> = {
  "comment.created": "notify.comment.created",
  "comment.mentioned": "notify.comment.mentioned",
  "document.mentioned": "notify.document.mentioned",
  "favorite.added": "notify.favorite.added",
  "like.added": "notify.like.added",
  "resource.permissions_changed": "notify.resource.permissions_changed",
  "resource.invited": "notify.resource.invited",
  "resource.transferred": "notify.resource.transferred",
  "access.requested": "notify.access.requested",
  "access.approved": "notify.access.approved",
  "access.rejected": "notify.access.rejected",
  "access.cancelled": "notify.access.cancelled",
  "invitation.accepted": "notify.invitation.accepted",
  "invitation.rejected": "notify.invitation.rejected",
  "invitation.cancelled": "notify.invitation.cancelled",
  "ticket.updated": "notify.ticket.updated",
  "ticket.reminded": "notify.ticket.reminded",
  "knowledge_book.failed": "notify.knowledgeBook.failed",
  "knowledge_book.review": "notify.knowledgeBook.review",
  "knowledge_book.publication": "notify.knowledgeBook.publication",
};

export function notificationMessageKey(type: string): MessageKey {
  return Object.prototype.hasOwnProperty.call(notificationKeys, type) ? notificationKeys[type]! : "notify.fallback";
}
