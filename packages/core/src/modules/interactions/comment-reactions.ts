import { sql } from "kysely";
import type { DB } from "../../../../db/src/index.js";
import type { CommentReaction } from "./comment-emoji.js";

/** Fetch at most three names per group, even on a large public thread.
 * Only called with IDs from an authorized page or a validated write. */
export async function commentReactions(
  db: DB,
  ids: string[],
  userId: string | undefined,
) {
  const groups = new Map<string, CommentReaction[]>();
  if (!ids.length) return groups;
  const { rows } = await sql<{
    comment_id: string;
    emoji: string;
    display_name: string;
    total: number | string;
    mine: number;
  }>`
    select comment_id, emoji, display_name, total, mine from (
      select r.comment_id, r.emoji, u.display_name,
        count(*) over reactions as total,
        max(case when r.user_id = ${userId ?? null} then 1 else 0 end) over reactions as mine,
        row_number() over (reactions order by r.created_at, r.user_id) as position,
        min(r.created_at) over reactions as first_at
      from comment_reactions r join users u on u.id = r.user_id
      where r.comment_id in (${sql.join(ids)})
      window reactions as (partition by r.comment_id, r.emoji)
    ) ranked
    where position <= 3
    order by comment_id, first_at, emoji, position
  `.execute(db);
  for (const row of rows) {
    const list = groups.get(row.comment_id) ?? [];
    let group = list.at(-1);
    if (group?.emoji !== row.emoji) {
      group = {
        emoji: row.emoji,
        count: Number(row.total),
        mine: Boolean(row.mine),
        names: [],
      };
      list.push(group);
      groups.set(row.comment_id, list);
    }
    if (row.display_name) group.names.push(row.display_name);
  }
  return groups;
}

export async function withCommentReactions<
  T extends { id: string; deleted_at: string | null },
>(db: DB, comments: T[], userId: string | undefined) {
  const ids = comments.filter((c) => !c.deleted_at).map((c) => c.id);
  const groups = await commentReactions(db, ids, userId);
  return comments.map((c) => ({ ...c, reactions: groups.get(c.id) ?? [] }));
}
