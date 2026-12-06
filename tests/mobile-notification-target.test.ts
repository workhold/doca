import { expect, it } from "vitest";
import { mobileNotificationTarget, type NoticeReference } from "../apps/mobile/src/notification-target";

const origin = "https://doca.example";
const id = "2ad2e59a-6120-45d0-903a-f75eea098e69";
const resource = "6204e9f2-1384-4055-9ca5-852a1096c5d7";
const target = (changes: Partial<NoticeReference>) => mobileNotificationTarget({
  id,
  type: "document.mentioned",
  resource_id: resource,
  ...changes,
}, origin);

it("gives the native ticket detail priority over the resource", () => {
  expect(target({ type: "access.requested", ticket_id: id })).toEqual({ kind: "ticket", id });
  expect(target({ type: "resource.invited" })).toEqual({ kind: "ticket" });
});

it("opens a document natively and delegates specific comments to the Web editor", () => {
  expect(target({ href: `#/r/${resource}?find=Example` })).toEqual({ kind: "document", id: resource, find: "Example" });
  expect(target({ type: "comment.mentioned", comment_id: id })).toEqual({ kind: "workspace", path: `/r/${resource}?comment=${id}` });
});

it("opens the exact knowledge book task and the matching plugin notification", () => {
  const bookPath = `/knowledge-books/${resource}?task=25`;
  expect(target({ type: "knowledge_book.review", href: `#${bookPath}` })).toEqual({ kind: "workspace", path: bookPath });
  expect(target({ type: "plugin.notification", href: `/api/v1/notifications/${id}/open` })).toEqual({ kind: "workspace", path: `/notifications/open/${id}` });
});

it.each([
  `https://elsewhere.example/#/r/${resource}`,
  `https://user@doca.example/#/r/${resource}`,
  `https://elsewhere.example/api/v1/notifications/${id}/open`,
  `/api/v1/notifications/${resource}/open`,
  `/api/v1/notifications/${id}/open?next=https://elsewhere.example`,
])("ignores an unexpected notification link %s", (href) => {
  expect(target({ type: "plugin.notification", href })).toBeNull();
});
