import { createHash } from "node:crypto";
import { sql, type InferResult } from "kysely";
import { transact, type DB } from "../../../../db/src/index.js";
import {
  cursorFingerprint,
  decodePageCursor,
  encodePageCursor,
} from "../../shared/cursor.js";
import { fail } from "../../shared/errors.js";
import { accessibleQuery, activeActor, authorize } from "../access/queries.js";
import type { Actor } from "../identity/passwords.js";
import { createResourceRunner } from "../resources/context.js";
import { createInteractions } from "./commands.js";
import { markNotificationsRead } from "./community.js";

type Input = Record<string, unknown>;

function required(input: Input, key: string) {
  const value = input[key];
  if (typeof value !== "string" || !value.trim())
    fail(400, "Missing review input: " + key);
  return value;
}

function page<T extends { id: string; created_at: string }>(
  rows: T[],
  limit: number,
  fingerprint: string,
  stamp = "",
) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      rows.length > limit && last
        ? encodePageCursor(fingerprint, stamp + last.created_at, last.id)
        : null,
  };
}

function link(resourceId: string, commentId: string) {
  return "#/r/" + resourceId + "?comment=" + commentId;
}

// Never return rich body data, attachment IDs or raw anchors containing source text.
// Normalized body already represents images with a placeholder.
function messages(db: DB, resourceId: string) {
  return db
    .selectFrom("comments as c")
    .innerJoin("users as u", "u.id", "c.author_id")
    .where("c.resource_id", "=", resourceId)
    .where("c.deleted_at", "is", null)
    .select([
      "c.id",
      "c.resource_id",
      "c.parent_id",
      "c.body",
      "u.display_name",
      "c.version",
      "c.resolved",
      "c.created_at",
      "c.updated_at",
    ])
    .select(
      sql<number>`case when c.anchor is null then 0 else 1 end`.as("anchored"),
    );
}

type Message = InferResult<ReturnType<typeof messages>>[number];

function project(row: Message, preview = false) {
  return {
    id: row.id,
    resourceId: row.resource_id,
    rootId: row.parent_id ?? row.id,
    authorName: row.display_name,
    text: preview ? Array.from(row.body).slice(0, 180).join("") : row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    resolved: !!row.resolved,
    anchored: !!row.anchored,
    href: link(row.resource_id, row.id),
  };
}

async function listComments(db: DB, actor: Actor, input: Input) {
  const id = required(input, "resourceId");
  await authorize(db, actor, id, "read_content");
  const state = required(input, "state");
  const fingerprint = cursorFingerprint({
    kind: "comment_list",
    actor: actor.id,
    id,
    state,
  });
  let q = messages(db, id).where("c.parent_id", "is", null);
  if (state !== "all")
    q = q.where("c.resolved", "=", Number(state === "resolved"));
  if (input.cursor !== undefined) {
    const cursor = decodePageCursor(required(input, "cursor"), fingerprint);
    q = q.where(
      sql<boolean>`(c.created_at, c.id) < (${cursor.value}, ${cursor.id})`,
    );
  }
  const rows = await q
    .orderBy("c.created_at", "desc")
    .orderBy("c.id", "desc")
    .limit(21)
    .execute();
  const { items, nextCursor } = page(rows, 20, fingerprint);
  return { items: items.map((row) => project(row, true)), nextCursor };
}

async function rootMessage(db: DB, id: string, rootId: string) {
  const root = await messages(db, id)
    .where("c.id", "=", rootId)
    .where("c.parent_id", "is", null)
    .executeTakeFirst();
  if (!root) fail(404, "Discussion not found");
  return root;
}

// The root version alone does not advance when a reply is added, edited or deleted.
// Include every reply in this transaction's snapshot, with bounded metadata pages.
async function threadStamp(db: DB, root: Message) {
  const hash = createHash("sha256").update(
    JSON.stringify([root.resource_id, root.id, root.version]),
  );
  const replies = db
    .selectFrom("comments")
    .where("resource_id", "=", root.resource_id)
    .where("parent_id", "=", root.id)
    .select(["id", "version", "deleted_at"])
    .orderBy("id")
    .limit(500);
  let start: string | undefined;
  for (;;) {
    const rows = await (
      start ? replies.where("id", ">", start) : replies
    ).execute();
    for (const row of rows)
      hash.update(
        JSON.stringify([row.id, row.version, row.deleted_at !== null]),
      );
    if (rows.length < 500) return hash.digest("hex");
    start = rows[rows.length - 1]!.id;
  }
}

function threadChanged(): never {
  fail(409, "Discussion changed. Read the thread again before continuing.");
}

async function readThread(db: DB, actor: Actor, input: Input) {
  const id = required(input, "resourceId"),
    commentId = required(input, "commentId");
  await authorize(db, actor, id, "read_content");
  const target = await messages(db, id)
    .where("c.id", "=", commentId)
    .executeTakeFirst();
  if (!target) fail(404, "Discussion not found");
  const root = target.parent_id
    ? await rootMessage(db, id, target.parent_id)
    : target;
  const stamp = await threadStamp(db, root);
  const fingerprint = cursorFingerprint({
    kind: "comment_thread",
    actor: actor.id,
    id,
    commentId,
    rootId: root.id,
  });
  let q = messages(db, id).where("c.parent_id", "=", root.id);
  if (input.cursor !== undefined) {
    const cursor = decodePageCursor(required(input, "cursor"), fingerprint);
    if (!cursor.value.startsWith(stamp)) threadChanged();
    q = q.where(
      sql<boolean>`(c.created_at, c.id) > (${cursor.value.slice(stamp.length)}, ${cursor.id})`,
    );
  }
  const rows = await q
    .orderBy("c.created_at")
    .orderBy("c.id")
    .limit(11)
    .execute();
  const { items, nextCursor } = page(rows, 10, fingerprint, stamp);
  return {
    root: project(root),
    target: project(target),
    replies: items.map((row) => project(row)),
    nextCursor,
    threadStamp: stamp,
  };
}

function richComment(input: Input) {
  const text = required(input, "text");
  if (text.length > 5000) fail(400, "Comment too long");
  return {
    version: 1,
    blocks: text.split(/\r\n?|\n/).map((line) => ({
      type: "paragraph",
      children: [{ type: "text", text: line }],
    })),
  };
}

async function checkedRoot(db: DB, actor: Actor, input: Input) {
  const id = required(input, "resourceId"),
    rootId = required(input, "rootId");
  await authorize(db, actor, id, "comment");
  const root = await rootMessage(db, id, rootId);
  if ((await threadStamp(db, root)) !== input.threadStamp) threadChanged();
  return root;
}

async function addComment(db: DB, actor: Actor, input: Input, reply: boolean) {
  const id = required(input, "resourceId");
  const root = reply ? await checkedRoot(db, actor, input) : null;
  const operations = createInteractions(db, createResourceRunner(db));
  const { id: commentId } = await operations.comment(
    actor,
    id,
    richComment(input),
    root?.id ?? null,
  );
  return {
    resourceId: id,
    commentId,
    rootId: root?.id ?? commentId,
    href: link(id, commentId),
  };
}

async function setResolved(
  db: DB,
  actor: Actor,
  input: Input,
  resolved: boolean,
) {
  const root = await checkedRoot(db, actor, input);
  if (input.version !== root.version || !!root.resolved === resolved)
    threadChanged();
  const operations = createInteractions(db, createResourceRunner(db));
  await operations.updateComment(actor, root.resource_id, root.id, {
    version: root.version,
    resolved,
  });
  const current = await rootMessage(db, root.resource_id, root.id);
  return {
    resourceId: current.resource_id,
    rootId: current.id,
    resolved: !!current.resolved,
    version: current.version,
  };
}

// Filter before keyset pagination. A deleted root suppresses every reply even
// though its child rows and the original notifications are retained.
function visibleNotices(db: DB, actor: Actor) {
  return db
    .selectFrom("notifications as n")
    .innerJoin("comments as c", (join) =>
      join
        .onRef("c.id", "=", "n.comment_id")
        .onRef("c.resource_id", "=", "n.resource_id"),
    )
    .innerJoin("comments as root", (join) =>
      join
        .on("root.id", "=", sql<string>`coalesce(c.parent_id,c.id)`)
        .onRef("root.resource_id", "=", "c.resource_id"),
    )
    .where("n.user_id", "=", actor.id)
    .where("n.type", "in", ["comment.created", "comment.mentioned"])
    .where("n.ticket_id", "is", null)
    .where("c.deleted_at", "is", null)
    .where("root.deleted_at", "is", null)
    .where("root.parent_id", "is", null)
    .where(accessibleQuery(sql.ref("n.resource_id"), actor))
    .select([
      "n.id",
      "n.created_at",
      "n.read_at",
      "n.type",
      "c.resource_id",
      "c.id as comment_id",
    ]);
}

async function listNotices(db: DB, actor: Actor, input: Input) {
  await activeActor(db, actor);
  const fingerprint = cursorFingerprint({
    kind: "notification_list",
    actor: actor.id,
    filter: input.kind,
    unreadOnly: input.unreadOnly,
  });
  let q = visibleNotices(db, actor);
  if (input.notificationId !== undefined) {
    q = q.where("n.id", "=", required(input, "notificationId"));
  } else {
    if (input.kind === "mentions")
      q = q.where("n.type", "=", "comment.mentioned");
    if (input.unreadOnly) q = q.where("n.read_at", "is", null);
    if (input.cursor !== undefined) {
      const cursor = decodePageCursor(required(input, "cursor"), fingerprint);
      q = q.where(
        sql<boolean>`(n.created_at, n.id) < (${cursor.value}, ${cursor.id})`,
      );
    }
  }
  const rows = await q
    .orderBy("n.created_at", "desc")
    .orderBy("n.id", "desc")
    .limit(51)
    .execute();
  const { items, nextCursor } = page(rows, 50, fingerprint);
  return {
    items: items.map((row) => ({
      notificationId: row.id,
      resourceId: row.resource_id,
      commentId: row.comment_id,
      kind: row.type,
      createdAt: row.created_at,
      read: row.read_at !== null,
      href: link(row.resource_id, row.comment_id),
    })),
    nextCursor,
  };
}

async function markRead(db: DB, actor: Actor, input: Input) {
  await activeActor(db, actor);
  const notificationId = required(input, "notificationId");
  const row = await visibleNotices(db, actor)
    .where("n.id", "=", notificationId)
    .executeTakeFirst();
  if (!row) fail(404, "Notification not found");
  const count = await markNotificationsRead(
    db,
    actor,
    [notificationId],
    "unread",
  );
  return {
    notificationId,
    read: true,
    changed: count === 1,
  };
}

const actions = {
  comment_list: listComments,
  comment_thread: readThread,
  notification_list: listNotices,
  notification_mark_read: markRead,
  comment_create: (db, actor, input) => addComment(db, actor, input, false),
  comment_reply: (db, actor, input) => addComment(db, actor, input, true),
  comment_resolve: (db, actor, input) => setResolved(db, actor, input, true),
  comment_reopen: (db, actor, input) => setResolved(db, actor, input, false),
} satisfies Record<
  string,
  (db: DB, actor: Actor, input: Input) => Promise<unknown>
>;

// The server validates strict tool schemas and supplies the guarded transaction
// on writes. transact reuses it, keeping the stamp check and native commands atomic.
export function reviewInteraction<T extends keyof typeof actions>(
  db: DB,
  actor: Actor,
  tool: T,
  input: Input,
): ReturnType<(typeof actions)[T]>;
export function reviewInteraction(
  db: DB,
  actor: Actor,
  tool: string,
  input: Input,
): Promise<unknown>;
export async function reviewInteraction(
  db: DB,
  actor: Actor,
  tool: string,
  input: Input,
): Promise<unknown> {
  if (!Object.hasOwn(actions, tool)) fail(400, "Unsupported review action");
  const action = actions[tool as keyof typeof actions];
  return transact<unknown>(db, (tx) => action(tx, actor, input));
}
