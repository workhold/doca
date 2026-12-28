import type { DB } from "@db/index.js";

const now = () => new Date().toISOString();

export async function addSearchUsers(db: DB) {
  await db
    .insertInto("users")
    .values(
      ["u", "guest"].map((id) => ({
        id,
        login: id,
        display_name: "U",
        password_hash: "x",
        admin: 0,
        status: "active",
        created_at: now(),
      })),
    )
    .execute();
}

export function resource(
  id: string,
  title: string,
  kind: "document" | "library" = "document",
) {
  return {
    id,
    kind,
    format: "rich_text",
    title,
    owner_id: "u",
    library_id: null,
    parent_id: null,
    access_mode: "custom",
    visibility: "public",
    version: 1,
    deleted_at: null,
    delete_batch: null,
    purged_at: null,
    created_at: now(),
    updated_at: now(),
    last_editor_id: null,
    last_edited_at: null,
    requests_enabled: 0,
    tree_order: 0,
    authz_revision: 1,
    history_readers: 0,
    discoverable: 1,
    public_role: "reader",
    content_bytes: 0,
    share_links_enabled: 0,
    page_width: "a4",
    cover_asset_id: null,
  } as const;
}

export async function addFileCopies(db: DB) {
  const at = now();
  await db
    .insertInto("storage_profiles")
    .values({ id: "p", active: 1, created_at: at })
    .execute();
  await db
    .insertInto("file_storage_objects")
    .values({
      id: "o",
      profile_id: "p",
      object_key: "object",
      sha256: "hash",
      size: 1,
      mime: "text/plain",
      category: "text",
      ai_description: null,
      ai_status: "done",
      ai_model: null,
      ai_generated_at: null,
      created_at: at,
    })
    .execute();
  await db
    .insertInto("file_items")
    .values(
      ["f", "g"].map((id) => ({
        id,
        storage_namespace: "host",
        owner_id: id === "f" ? "u" : "guest",
        parent_type: "system" as const,
        parent_id: "root",
        storage_object_id: "o",
        name: "Shared notes.txt",
        mime: "text/plain",
        size: 1,
        metadata: "{}",
        ai_description_override: null,
        locked: 0,
        version: 1,
        created_at: at,
        updated_at: at,
        deleted_at: null,
        delete_batch: null,
      })),
    )
    .execute();
}
