import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { CanvasModel } from "@smartdoca/canvas/model";
import {
  EditorController,
  createTextElement,
  readDocument,
} from "@smartdoca/slides/core";
import {
  b64,
  createDocuments,
  unb64,
} from "@core/modules/collaboration/documents.js";
import {
  restoreSurface,
  surfaceCodec,
} from "@core/modules/documents/codecs/surfaces.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { reviewInteraction } from "@core/modules/interactions/mcp-review.js";
import { createContent } from "@core/workflows/resources.js";
import { transact, type DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";

let db: DB, owner: Actor, reviewer: Actor, resourceId: string;
let content: ReturnType<typeof createContent>;

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const account = (login: string) => ({
    login,
    displayName: login,
    password: randomUUID(),
  });
  owner = {
    ...(await createUser(db, account("author"), { bootstrap: true })),
    admin: 1,
  };
  reviewer = {
    ...(await createUser(db, account("reviewer"), { actor: owner })),
    admin: 0,
  };
  content = createContent(db);
  resourceId = (
    await content.create(owner, {
      kind: "document",
      format: "rich_text",
      title: "Review",
    })
  ).id;
  await grant("commenter");
});
afterEach(async () => db.destroy());

async function grant(role?: "reader" | "commenter" | "manager") {
  await content.permissions(owner, resourceId, {
    version: (await content.detail(owner, resourceId)).resource.version,
    visibility: "invited",
    accessMode: "custom",
    grants: role ? [{ userId: reviewer.id, role }] : [],
  });
}
const body = (text: string) => ({
  version: 1,
  blocks: [{ type: "paragraph", children: [{ type: "text", text }] }],
});
const thread = (commentId: string, actor = owner, cursor?: string) =>
  reviewInteraction(db, actor, "comment_thread", {
    resourceId,
    commentId,
    cursor,
  });
const list = (state = "open", cursor?: string) =>
  reviewInteraction(db, owner, "comment_list", { resourceId, state, cursor });
const notices = (actor = owner, params: Record<string, unknown> = {}) =>
  reviewInteraction(db, actor, "notification_list", {
    kind: "all",
    unreadOnly: false,
    ...params,
  });

it("uses native comments and optimistic checks, without turning text into mentions or exposing a private anchor", async () => {
  const created = await reviewInteraction(db, owner, "comment_create", {
    resourceId,
    text: "Hello @reviewer\nReady?",
  });
  const rootId = created.commentId;
  expect(created.rootId).toBe(rootId);
  expect((await notices(reviewer)).items).toEqual([]);
  const snapshot = await thread(rootId, reviewer);
  expect(snapshot.root).toMatchObject({
    version: 1,
    resolved: false,
    authorName: "author",
    text: "Hello @reviewer\nReady?",
    anchored: false,
  });
  const initial = {
    resourceId,
    rootId,
    version: 1,
    threadStamp: snapshot.threadStamp,
  };
  await expect(
    reviewInteraction(db, reviewer, "comment_resolve", initial),
  ).rejects.toMatchObject({ status: 403 });
  const reply = await reviewInteraction(db, reviewer, "comment_reply", {
    ...initial,
    text: "Yes",
  });
  const afterReply = await thread(reply.commentId);
  expect(afterReply.target.id).toBe(reply.commentId);
  expect(afterReply.root.id).toBe(rootId);
  expect(afterReply.threadStamp).not.toBe(initial.threadStamp);
  await expect(
    reviewInteraction(db, owner, "comment_reply", {
      ...initial,
      text: "Again",
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    reviewInteraction(db, owner, "comment_resolve", initial),
  ).rejects.toMatchObject({ status: 409 });
  const current = { ...initial, threadStamp: afterReply.threadStamp };
  await expect(
    reviewInteraction(db, owner, "comment_reply", {
      ...current,
      rootId: reply.commentId,
      text: "Nested",
    }),
  ).rejects.toThrow();
  await expect(
    reviewInteraction(db, owner, "comment_resolve", { ...current, version: 2 }),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await reviewInteraction(db, owner, "comment_resolve", current),
  ).toMatchObject({ version: 2, resolved: true });
  expect((await list()).items).toHaveLength(0);
  expect((await list("resolved")).items).toHaveLength(1);
  const closed = {
    ...initial,
    version: 2,
    threadStamp: (await thread(rootId)).threadStamp,
  };
  await expect(
    reviewInteraction(db, owner, "comment_reply", { ...closed, text: "Late" }),
  ).rejects.toThrow();
  await expect(
    reviewInteraction(db, owner, "comment_resolve", closed),
  ).rejects.toThrow();
  await grant("manager");
  expect(
    await reviewInteraction(db, reviewer, "comment_reopen", closed),
  ).toMatchObject({ version: 3, resolved: false });
  expect((await notices()).items).toHaveLength(1);
});

it("binds pages to the reader, document, filter, target and thread state across interleaved messages", async () => {
  const { id } = await content.comment(owner, resourceId, body("Root"), null);
  const { id: other } = await content.comment(
    owner,
    resourceId,
    body("Other"),
    null,
  );
  const when = new Date().toISOString();
  const rows = Array.from({ length: 230 }, (_, i) => ({
    id: randomUUID(),
    resource_id: resourceId,
    author_id: reviewer.id,
    parent_id: i % 10 === 0 ? null : i % 2 ? id : other,
    body: "Reply " + i,
    body_json: JSON.stringify(body("Reply " + i)),
    anchor: null,
    version: 1,
    resolved: 0,
    created_at: when,
    updated_at: when,
    deleted_at: null,
  }));
  await db.insertInto("comments").values(rows).execute();
  const first = await list();
  expect(first.items).toHaveLength(20);
  expect((await list("open", first.nextCursor!)).items).toHaveLength(5);
  await expect(list("all", first.nextCursor!)).rejects.toMatchObject({
    status: 400,
  });
  const snapshot = await thread(id);
  expect(snapshot.replies).toHaveLength(10);
  const seen = new Set(snapshot.replies.map((r) => r.id));
  let cursor = snapshot.nextCursor;
  while (cursor) {
    const page = await thread(id, owner, cursor);
    for (const item of page.replies) {
      expect(item.rootId).toBe(id);
      seen.add(item.id);
    }
    cursor = page.nextCursor;
  }
  expect(seen.size).toBe(115);
  await expect(thread(other, owner, snapshot.nextCursor!)).rejects.toThrow();
  await expect(thread(id, reviewer, snapshot.nextCursor!)).rejects.toThrow();
  const reply = snapshot.replies[0]!;
  await content.updateComment(owner, resourceId, reply.id, {
    version: 1,
    deleted: true,
  });
  await expect(thread(reply.id)).rejects.toMatchObject({ status: 404 });
  await expect(thread(id, owner, snapshot.nextCursor!)).rejects.toMatchObject({
    status: 409,
  });
  const anotherReply = (await thread(id)).replies[0]!;
  await content.updateComment(owner, resourceId, id, {
    version: 1,
    deleted: true,
  });
  await expect(thread(anotherReply.id)).rejects.toMatchObject({ status: 404 });
  expect((await list()).items.map((r) => r.id)).not.toContain(id);
});

it("limits notifications to visible comment targets and marks only the requested recipient's row read", async () => {
  const { id: rootId } = await content.comment(
    owner,
    resourceId,
    body("Root"),
    null,
  );
  const { id: reply } = await content.comment(
    reviewer,
    resourceId,
    body("Simple"),
    rootId,
  );
  await content.comment(
    reviewer,
    resourceId,
    {
      version: 1,
      blocks: [
        {
          type: "paragraph",
          children: [{ type: "mention", userId: owner.id }],
        },
      ],
    },
    null,
  );
  await content.reaction(reviewer, resourceId, "like", true);
  expect((await notices()).items).toHaveLength(2);
  const mentioned = (await notices(owner, { kind: "mentions" })).items;
  expect(mentioned).toHaveLength(1);
  const notificationId = mentioned[0]!.notificationId;
  expect(JSON.stringify(mentioned)).not.toContain("@author");
  const input = { notificationId };
  await expect(
    reviewInteraction(db, reviewer, "notification_mark_read", input),
  ).rejects.toMatchObject({ status: 404 });
  expect((await notices(owner, { unreadOnly: true })).items).toHaveLength(2);
  expect(
    await reviewInteraction(db, owner, "notification_mark_read", input),
  ).toMatchObject({ read: true, changed: true });
  expect(
    await reviewInteraction(db, owner, "notification_mark_read", input),
  ).toMatchObject({ read: true, changed: false });
  expect(
    (await reviewInteraction(db, owner, "notification_list", input)).items,
  ).toMatchObject([{ notificationId, read: true }]);
  const remaining = (await notices(owner, { unreadOnly: true })).items;
  expect(remaining).toMatchObject([{ commentId: reply }]);
  await content.updateComment(owner, resourceId, rootId, {
    version: 1,
    deleted: true,
  });
  expect((await notices(owner, { unreadOnly: true })).items).toEqual([]);
  await expect(
    reviewInteraction(db, owner, "notification_mark_read", {
      notificationId: remaining[0]!.notificationId,
    }),
  ).rejects.toMatchObject({ status: 404 });
});

it("checks document identity and live permissions, discards rolled back writes and rejects unsupported operations", async () => {
  const md = await content.create(owner, {
    kind: "document",
    title: "Markdown",
    format: "markdown",
  });
  const { commentId } = await reviewInteraction(db, owner, "comment_create", {
    resourceId: md.id,
    text: "Other",
  });
  await expect(thread(commentId)).rejects.toMatchObject({ status: 404 });
  await expect(
    reviewInteraction(db, owner, "comment_create", { resourceId, text: "   " }),
  ).rejects.toThrow();
  await expect(
    reviewInteraction(db, owner, "comment_create", {
      resourceId,
      text: "a".repeat(5001),
    }),
  ).rejects.toThrow();
  await expect(
    reviewInteraction(db, owner, "comment_create", {
      resourceId,
      text: "a\n".repeat(51),
    }),
  ).rejects.toThrow();
  await expect(
    transact(db, async (tx) => {
      await reviewInteraction(tx, reviewer, "comment_create", {
        resourceId,
        text: "Will roll back",
      });
      throw new Error("Rollback");
    }),
  ).rejects.toThrow("Rollback");
  expect((await list()).items).toEqual([]);
  expect((await notices()).items).toEqual([]);
  const { id } = await content.comment(
    reviewer,
    resourceId,
    body("Root"),
    null,
  );
  await content.comment(owner, resourceId, body("Notice"), id);
  const notice = (await notices(reviewer)).items[0]!;
  await grant("reader");
  const { threadStamp } = await thread(id, reviewer);
  await expect(
    reviewInteraction(db, reviewer, "comment_resolve", {
      resourceId,
      rootId: id,
      threadStamp,
      version: 1,
    }),
  ).rejects.toMatchObject({ status: 403 });
  await grant();
  await expect(thread(id, reviewer)).rejects.toMatchObject({ status: 404 });
  await expect(
    reviewInteraction(db, reviewer, "comment_reply", {
      resourceId,
      rootId: id,
      threadStamp,
      text: "Late",
    }),
  ).rejects.toMatchObject({ status: 404 });
  expect((await notices(reviewer)).items).toEqual([]);
  await expect(
    reviewInteraction(db, reviewer, "notification_mark_read", {
      notificationId: notice.notificationId,
    }),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    reviewInteraction(db, owner, "comment_delete", {
      resourceId,
      rootId: id,
      threadStamp,
    }),
  ).rejects.toThrow();
});

async function nativeAnchor(format: "spreadsheet" | "presentation" | "canvas") {
  const docs = createDocuments(db);
  const protocol = {
    codec: surfaceCodec(format),
    schemaVersion: { spreadsheet: 6, presentation: 2, canvas: 1 }[format],
    protocolVersion: 1,
  };
  const initial = await docs.exchange(owner, resourceId, protocol);
  const epochId = initial.epochId!;
  if (format === "spreadsheet") {
    const current = await restoreSurface(db, resourceId, format);
    return {
      version: 4,
      epochId,
      sheetId: current.baseline!.snapshot.sheetOrder[0]!,
      rowIds: ["b:0"],
      columnIds: ["b:0"],
    };
  }
  const submit = (update: Uint8Array) =>
    docs.exchange(owner, resourceId, {
      ...protocol,
      epochId,
      messageId: randomUUID(),
      update: b64(update),
    });
  if (format === "canvas") {
    const model = CanvasModel.restore({
      codec: "aidcanvas-yjs",
      schemaVersion: 1,
      epochId,
      update: unb64(initial.update),
    });
    try {
      const vector = model.stateVector();
      model.add({
        id: "private-element",
        tag: "Text",
        text: "Private shape",
        x: 20,
        y: 30,
      });
      await submit(model.diff(vector).update);
      return model.captureAnchor(["private-element"]);
    } finally {
      model.dispose();
    }
  }
  const doc = new Y.Doc();
  Y.applyUpdate(doc, unb64(initial.update));
  const editor = new EditorController(doc);
  try {
    const slideId = readDocument(doc).slideOrder[0]!;
    const vector = Y.encodeStateVector(doc);
    const text = createTextElement("Private slide");
    editor.insert(slideId, text);
    await submit(Y.encodeStateAsUpdate(doc, vector));
    return { type: "elements", epochId, slideId, elementIds: [text.id] };
  } finally {
    editor.dispose();
    doc.destroy();
  }
}

it.each([
  "rich_text",
  "markdown",
  "spreadsheet",
  "canvas",
  "presentation",
] as const)(
  "replies to existing %s discussions without copying private anchors or accepting unsupported whole-document comments",
  async (format) => {
    resourceId = (
      await content.create(owner, {
        kind: "document",
        format,
        title: "Native discussion",
      })
    ).id;
    let rootId: string;
    if (format === "markdown" || format === "rich_text") {
      rootId = (
        await reviewInteraction(db, owner, "comment_create", {
          resourceId,
          text: "Original",
        })
      ).rootId;
    } else {
      await expect(
        reviewInteraction(db, owner, "comment_create", {
          resourceId,
          text: "Whole",
        }),
      ).rejects.toMatchObject({ status: 400 });
      const anchor = await nativeAnchor(format);
      rootId = (
        await content.comment(
          owner,
          resourceId,
          body("Original"),
          null,
          JSON.stringify(anchor),
        )
      ).id;
      const snapshot = await thread(rootId);
      expect(snapshot.root.anchored).toBe(true);
      expect(JSON.stringify(snapshot)).not.toContain(anchor.epochId);
    }
    const initial = await thread(rootId);
    const reply = await reviewInteraction(db, owner, "comment_reply", {
      resourceId,
      rootId,
      threadStamp: initial.threadStamp,
      text: "Reply",
    });
    const current = await thread(reply.commentId);
    expect(current.root.id).toBe(rootId);
    expect(current.replies).toMatchObject([{ text: "Reply", anchored: false }]);
    const request = {
      resourceId,
      rootId,
      version: current.root.version,
      threadStamp: current.threadStamp,
    };
    expect(
      await reviewInteraction(db, owner, "comment_resolve", request),
    ).toMatchObject({ resolved: true, version: 2 });
    const closed = await thread(rootId);
    expect(
      await reviewInteraction(db, owner, "comment_reopen", {
        ...request,
        version: closed.root.version,
        threadStamp: closed.threadStamp,
      }),
    ).toMatchObject({ resolved: false, version: 3 });
  },
);

it("filters and keyset-pages comment notices before applying the page limit", async () => {
  const { id } = await content.comment(
    reviewer,
    resourceId,
    body("Visible"),
    null,
  );
  const created_at = new Date().toISOString();
  await db
    .insertInto("notifications")
    .values(
      Array.from({ length: 100 }, (_, i) => ({
        id: randomUUID(),
        user_id: owner.id,
        resource_id: resourceId,
        comment_id: id,
        actor_id: reviewer.id,
        read_at: null,
        created_at,
        type: i % 2 ? "comment.mentioned" : "favorite.added",
      })),
    )
    .execute();
  const first = await notices();
  expect(first.items).toHaveLength(50);
  expect(first.nextCursor).toBeTruthy();
  const rest = await notices(owner, { cursor: first.nextCursor });
  expect(rest.items).toHaveLength(1);
  expect(
    new Set([...first.items, ...rest.items].map((row) => row.notificationId))
      .size,
  ).toBe(51);
  await expect(
    notices(owner, { cursor: first.nextCursor, kind: "mentions" }),
  ).rejects.toMatchObject({ status: 400 });
  expect((await notices(owner, { kind: "mentions" })).items).toHaveLength(50);
});

it("permits a single submission for racing replies using the same thread state", async () => {
  const { id: rootId } = await content.comment(
    owner,
    resourceId,
    body("Root"),
    null,
  );
  const { threadStamp } = await thread(rootId);
  const results = await Promise.allSettled(
    ["First", "Second"].map((text) =>
      reviewInteraction(db, reviewer, "comment_reply", {
        resourceId,
        rootId,
        text,
        threadStamp,
      }),
    ),
  );
  expect(
    results.filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  expect(
    results.find((result) => result.status === "rejected")?.reason,
  ).toMatchObject({ status: 409 });
  expect((await thread(rootId)).replies).toHaveLength(1);
  expect((await notices()).items).toHaveLength(1);
});

it("keeps images as placeholders and a short preview on root listings", async () => {
  const profile = await db
    .selectFrom("storage_profiles")
    .select("id")
    .executeTakeFirstOrThrow();
  const assetId = randomUUID();
  await db
    .insertInto("assets")
    .values({
      id: assetId,
      owner_id: owner.id,
      resource_id: resourceId,
      purpose: "comment_image",
      profile_id: profile.id,
      object_key: "private.png",
      filename: "private.png",
      mime: "image/png",
      size: 20,
      created_at: new Date().toISOString(),
      deleted_at: null,
    })
    .execute();
  const longText = "abcdefghij".repeat(24);
  const { id } = await content.comment(
    owner,
    resourceId,
    {
      version: 1,
      blocks: [{ type: "image", assetId }, ...body(longText).blocks],
    },
    null,
  );
  const first = await list();
  expect(first.items[0]!.text).toHaveLength(180);
  const result = await thread(id, reviewer);
  expect(result.root.text).toBe("[图片]\n" + longText);
  expect(JSON.stringify(result)).not.toContain(assetId);
  expect(JSON.stringify(result)).not.toContain("private.png");
});
