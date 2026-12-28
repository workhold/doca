import { sql } from "kysely";
import { databaseDriver, transact } from "./transactions.js";
import type { DB } from "./schema.js";
import { fileExtractText } from "./file-extract-text.js";
import { tokenizeSearchText } from "./search-tokenizer.js";

const FTS_NAME = "search_fts_docs";
const PENDING_NAME = "search_fts_pending";
const PG_INDEX = "search_text_index";
const PENDING_SQL = `CREATE TABLE "${PENDING_NAME}" ("source_kind" varchar(16) not null, "source_key" varchar(64) not null, primary key ("source_kind", "source_key"))`;
const FTS_SQL = `CREATE VIRTUAL TABLE "${FTS_NAME}" USING fts5("source_key" UNINDEXED, "source_kind" UNINDEXED, "title_tokens", "body_tokens")`;

// Compare the catalog shape instead of SQLite's generated SQL formatting.
const shadows = new Map([
  ["search_fts_docs_data", "id INTEGER PK1,block BLOB"],
  ["search_fts_docs_idx", "segid PK1,term PK2,pgno WITHOUT ROWID"],
  ["search_fts_docs_content", "id INTEGER PK1,c0,c1,c2,c3"],
  ["search_fts_docs_docsize", "id INTEGER PK1,sz BLOB"],
  ["search_fts_docs_config", "k PK1,v WITHOUT ROWID"],
]);

// The same source identity and fan-out rules drive both engines. A single
// storage object (including its extraction) can be shared by many file items.
const sources = [
  { table: "resources", suffix: "resources", key: "id", kind: "resource" },
  { table: "knowledge_books", suffix: "books", key: "id", kind: "book" },
  {
    table: "document_states",
    suffix: "states",
    key: "resource_id",
    kind: "document",
  },
  { table: "file_items", suffix: "file_items", key: "id", kind: "file" },
  {
    table: "file_storage_objects",
    suffix: "file_objects",
    key: "id",
    kind: "object",
  },
  {
    table: "file_extracts",
    suffix: "file_extracts",
    key: "storage_object_id",
    kind: "object",
  },
] as const;
type Source = (typeof sources)[number];

function enqueue(source: Source, row: "OLD" | "NEW", postgres: boolean) {
  const key = `${row}.${source.key}`;
  const kind = source.kind === "resource" ? `${row}.kind` : `'${source.kind}'`;
  const values =
    source.kind === "object"
      ? `SELECT 'file',id FROM file_items WHERE storage_object_id=${key}`
      : source.kind === "book"
        ? `SELECT kind,id FROM resources WHERE id=${key}
         UNION ALL SELECT 'file',id FROM file_items WHERE parent_type='document' AND parent_id=${key}`
        : `VALUES (${kind},${key})`;
  // A PostgreSQL writer must also lock an existing dirty row. Otherwise a
  // concurrent transaction could consume it using a pre-edit snapshot.
  const conflict = postgres
    ? "DO UPDATE SET source_key=excluded.source_key"
    : "DO NOTHING";
  return `INSERT INTO ${PENDING_NAME} (source_kind,source_key) ${values} ON CONFLICT (source_kind,source_key) ${conflict};`;
}

const sqliteTriggers = new Map<string, { table: string; ddl: string }>();
for (const source of sources) {
  for (const op of ["INSERT", "UPDATE", "DELETE"] as const) {
    const name = `search_fts_${source.suffix}_a${op[0]!.toLowerCase()}`;
    const guard =
      source.kind === "book" && op === "UPDATE" ? " WHEN OLD.id <> NEW.id" : "";
    const body = [
      ...(op !== "INSERT" ? [enqueue(source, "OLD", false)] : []),
      ...(op !== "DELETE" ? [enqueue(source, "NEW", false)] : []),
    ].join(" ");
    sqliteTriggers.set(name, {
      table: source.table,
      ddl: `CREATE TRIGGER "${name}" AFTER ${op} ON "${source.table}"${guard} BEGIN ${body} END`,
    });
  }
}

export function isSearchFallbackObject(
  name: string,
  tableName = name,
  driver: "postgres" | "sqlite" = "sqlite",
  type = "table",
) {
  if (driver === "postgres") return name === PENDING_NAME || name === PG_INDEX;
  if (type === "trigger") return sqliteTriggers.get(name)?.table === tableName;
  return (
    type === "table" &&
    name === tableName &&
    (name === PENDING_NAME || name === FTS_NAME || shadows.has(name))
  );
}

function invalid(name: string): never {
  throw new Error(
    `Invalid or incomplete search fallback object ${name}; restore the database or rebuild from canonical document and file data`,
  );
}

/** A new installation has no managed objects. Partial loss is never an upgrade. */
async function sqliteInstalled(db: DB) {
  const names = [
    PENDING_NAME,
    FTS_NAME,
    ...shadows.keys(),
    ...sqliteTriggers.keys(),
  ];
  const { rows } = await sql<{
    name: string;
    type: string;
    ddl: string;
    owner: string;
    kind: string;
    wr: number;
  }>`
    select s.name,s.type,s.sql as ddl,s.tbl_name as owner,t.type as kind,t.wr
    from sqlite_schema s left join pragma_table_list t on t.schema='main' and t.name=s.name
    where s.name in (${sql.join(names)})`.execute(db);
  if (!rows.length) return false;
  const objects = new Map(rows.map((row) => [row.name, row]));
  if (objects.get(PENDING_NAME)?.ddl !== PENDING_SQL) invalid(PENDING_NAME);
  if (
    objects.get(FTS_NAME)?.kind !== "virtual" ||
    objects.get(FTS_NAME)?.ddl !== FTS_SQL
  )
    invalid(FTS_NAME);
  for (const [name, expected] of shadows) {
    const object = objects.get(name);
    if (object?.kind !== "shadow") invalid(name);
    const result = await sql<{
      name: string;
      type: string;
      pk: number;
      hidden: number;
      dflt_value: string | null;
    }>`
      select name,type,pk,hidden,dflt_value from pragma_table_xinfo(${name}, 'main') order by cid`.execute(
      db,
    );
    const columns = result.rows.map((column) => {
      if (column.hidden || column.dflt_value !== null) invalid(name);
      return [column.name, column.type, column.pk ? `PK${column.pk}` : ""]
        .filter(Boolean)
        .join(" ");
    });
    const shape = columns.join(",") + (object.wr ? " WITHOUT ROWID" : "");
    if (shape !== expected) invalid(name);
  }
  for (const [name, trigger] of sqliteTriggers) {
    const current = objects.get(name);
    if (
      current?.type !== "trigger" ||
      current.owner !== trigger.table ||
      current.ddl !== trigger.ddl
    )
      invalid(name);
  }
  return true;
}

// Generate table-specific branches so e.g. a document_states deletion reads
// OLD.resource_id, never an id field that does not exist on that row type.
const pgTriggerBody = `BEGIN
  CASE TG_TABLE_NAME
    ${sources
      .map(
        (
          source,
        ) => `WHEN '${source.table}' THEN${source.kind === "book" ? "\n      IF TG_OP = 'UPDATE' AND OLD.id = NEW.id THEN RETURN NULL; END IF;" : ""}
      IF TG_OP = 'DELETE' THEN
        ${enqueue(source, "OLD", true)}
      ELSE
        IF TG_OP = 'UPDATE' AND (OLD.${source.key} <> NEW.${source.key}${source.kind === "resource" ? " OR OLD.kind <> NEW.kind" : ""}) THEN
          ${enqueue(source, "OLD", true)}
        END IF;
        ${enqueue(source, "NEW", true)}
      END IF;`,
      )
      .join("\n    ")}
  END CASE;
  RETURN NULL;
END;`;

const pgIndexes = new Map([
  ["search_text_index_title_gin", "title_tokens"],
  ["search_text_index_combined_gin", "(title_tokens || body_tokens)"],
]);

async function postgresInstalled(db: DB) {
  const { rows } = await sql<{ name: string; columns: string[]; pk: string }>`
    select c.relname as name,
      array(select a.attname || ' ' || format_type(a.atttypid,a.atttypmod)
        || case when a.attnotnull then ' not null' else '' end
        || case when a.attgenerated='s' then ' generated ' else '' end
        || coalesce(pg_get_expr(d.adbin,d.adrelid),'')
        from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
        where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped order by a.attnum) as columns,
      (select pg_get_constraintdef(k.oid) from pg_constraint k where k.conrelid=c.oid and k.contype='p') as pk
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname=current_schema() and c.relkind='r' and c.relname in ('search_fts_pending','search_text_index')`.execute(
    db,
  );
  const triggers = await sql<{
    name: string;
    table_name: string;
    body: string;
  }>`
    select t.tgname as name,c.relname as table_name,p.prosrc as body from pg_trigger t
    join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    join pg_proc p on p.oid=t.tgfoid and p.pronamespace=n.oid
    where n.nspname=current_schema() and not t.tgisinternal and t.tgtype=29
      and t.tgenabled='O' and t.tgqual is null and t.tgnargs=0 and t.tgattr=''::int2vector
      and p.proname='doca_mark_search_fallback' and not p.prosecdef`.execute(
    db,
  );
  if (!rows.length && !triggers.rows.length) return false;
  const key = "source_key character varying(64) not null";
  const kind = "source_kind character varying(16) not null";
  for (const [name, columns] of [
    [PENDING_NAME, [kind, key]],
    [
      PG_INDEX,
      [
        key,
        kind,
        "title_text text not null",
        "body_text text not null",
        "title_tokens tsvector generated to_tsvector('simple'::regconfig, title_text)",
        "body_tokens tsvector generated to_tsvector('simple'::regconfig, body_text)",
      ],
    ],
  ] as const) {
    const table = rows.find((row) => row.name === name);
    if (
      table?.pk !== "PRIMARY KEY (source_kind, source_key)" ||
      table.columns.join("|") !== columns.join("|")
    )
      invalid(name);
  }
  const indexes = await sql<{ name: string; expr: string }>`
    select i.relname as name,pg_get_indexdef(ix.indexrelid,1,true) as expr from pg_index ix
    join pg_class i on i.oid=ix.indexrelid join pg_class c on c.oid=ix.indrelid
    join pg_namespace n on n.oid=c.relnamespace join pg_am am on am.oid=i.relam
    where n.nspname=current_schema() and c.relname='search_text_index' and am.amname='gin'
      and ix.indisvalid and ix.indisready and ix.indpred is null and ix.indnatts=1`.execute(
    db,
  );
  for (const [name, expr] of pgIndexes) {
    const actual = indexes.rows.find((row) => row.name === name)?.expr;
    if (actual !== expr && `(${actual})` !== expr) invalid(name);
  }
  for (const source of sources) {
    const name = `search_fts_${source.suffix}`;
    const trigger = triggers.rows.find(
      (row) => row.name === name && row.table_name === source.table,
    );
    if (trigger?.body !== pgTriggerBody) invalid(name);
  }
  return true;
}

async function installed(db: DB) {
  return databaseDriver(db) === "sqlite"
    ? sqliteInstalled(db)
    : postgresInstalled(db);
}

export async function validateSearchFallbackSchema(db: DB) {
  if (!(await installed(db))) invalid(PENDING_NAME);
}

export async function ensureSearchFallbackSchema(
  db: DB,
  previouslyInstalled = false,
) {
  return transact(db, async (tx) => {
    if (await installed(tx)) return;
    if (previouslyInstalled) invalid(PENDING_NAME);
    await sql.raw(PENDING_SQL).execute(tx);
    if (databaseDriver(tx) === "sqlite") {
      await sql.raw(FTS_SQL).execute(tx);
      for (const { ddl } of sqliteTriggers.values())
        await sql.raw(ddl).execute(tx);
    } else {
      await sql`create table search_text_index (
        source_key varchar(64) not null, source_kind varchar(16) not null,
        title_text text not null, body_text text not null,
        title_tokens tsvector generated always as (to_tsvector('simple', title_text)) stored,
        body_tokens tsvector generated always as (to_tsvector('simple', body_text)) stored,
        primary key (source_kind, source_key))`.execute(tx);
      for (const [name, expr] of pgIndexes)
        await sql
          .raw(`create index ${name} on search_text_index using gin (${expr})`)
          .execute(tx);
      await sql
        .raw(
          `create function doca_mark_search_fallback() returns trigger language plpgsql as $$${pgTriggerBody}$$`,
        )
        .execute(tx);
      for (const source of sources)
        await sql
          .raw(
            `create trigger search_fts_${source.suffix} after insert or update or delete on ${source.table} for each row execute function doca_mark_search_fallback()`,
          )
          .execute(tx);
    }
    await validateSearchFallbackSchema(tx);
    await rebuildSearchFallbackIndex(tx);
  });
}

async function readSources(db: DB, kind: string, keys: string[]) {
  if (kind === "file") {
    const files = await db
      .selectFrom("file_items as f")
      .innerJoin("file_storage_objects as o", "o.id", "f.storage_object_id")
      .leftJoin("file_extracts as e", (join) =>
        join
          .onRef("e.storage_object_id", "=", "o.id")
          .on("e.status", "=", "ready"),
      )
      .select([
        "f.id",
        "f.name",
        "f.ai_description_override",
        "o.ai_description",
        "e.result",
      ])
      .where("f.id", "in", keys)
      .where("f.deleted_at", "is", null)
      .where(
        sql<boolean>`not (f.parent_type='document' and exists (select 1 from knowledge_books b where b.id=f.parent_id))`,
      )
      .execute();
    return files.map((f) => ({
      id: f.id,
      title: f.name,
      body: [
        f.ai_description_override,
        f.ai_description,
        fileExtractText(f.result),
      ]
        .filter(Boolean)
        .join("\n"),
    }));
  }
  if (kind !== "library" && kind !== "document") invalid(PENDING_NAME);
  const resources = await db
    .selectFrom("resources as r")
    .leftJoin("document_states as s", "s.resource_id", "r.id")
    .select(["r.id", "r.title", "s.text"])
    .where("r.id", "in", keys)
    .where("r.kind", "=", kind)
    .where(
      sql<boolean>`not exists (select 1 from knowledge_books b where b.id=r.id)`,
    )
    .execute();
  return resources.map((r) => ({
    id: r.id,
    title: r.title,
    body: kind === "document" ? (r.text ?? "") : "",
  }));
}

// source_key and source_kind are UNINDEXED in FTS5. A delete by those fields
// alone scans every stored body. Use SQLite's indexed rowid ranges as a lookup
// hint only. A 32-bit hash plus 20 offset bits stays in JS's exact integer range.
const rangeSize = 2 ** 20;
function rangeStart(kind: string, key: string) {
  let hash = 0;
  for (const char of kind + ":" + key)
    hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return hash * rangeSize + 1;
}

async function sqliteRowids(db: DB, kind: string, keys: string[]) {
  const ranges = new Map(keys.map((key) => [key, rangeStart(kind, key)]));
  const bases = Array.from(new Set(ranges.values()), (base) => sql`(${base})`);
  // CROSS JOIN keeps the small batch outside the rowid scans. better-sqlite3
  // binds JS numbers as REAL. FTS5 only seeks on INTEGER range boundaries,
  // even when EXPLAIN reports the same virtual-table plan for both.
  const { rows } = await sql<{
    rowid: number;
    source_kind: string;
    source_key: string;
  }>`
    with ranges(base) as (values ${sql.join(bases)})
    select d.rowid,d.source_kind,d.source_key from ranges cross join search_fts_docs d
    where d.rowid between cast(base as integer) and cast(base+${rangeSize - 1} as integer)`.execute(
    db,
  );
  const ids = new Map<string, number>();
  const used = new Set<number>();
  const remove: number[] = [];
  for (const row of rows) {
    used.add(row.rowid);
    if (row.source_kind !== kind || !ranges.has(row.source_key)) continue;
    // Reuse a single rowid, but remove every copy of this exact identity.
    remove.push(row.rowid);
    if (!ids.has(row.source_key)) ids.set(row.source_key, row.rowid);
  }
  for (let i = 0; i < remove.length; i += 128)
    await sql`delete from search_fts_docs where rowid in (${sql.join(remove.slice(i, i + 128))})`.execute(
      db,
    );
  for (const [key, base] of ranges) {
    if (ids.has(key)) continue;
    let id = base;
    while (used.has(id)) id++;
    if (id >= base + rangeSize) invalid(FTS_NAME);
    ids.set(key, id);
    used.add(id);
  }
  return ids;
}

async function claimBatch(db: DB, skipLocked: boolean) {
  const batch = db
    .selectFrom(PENDING_NAME)
    .selectAll()
    .orderBy("source_kind")
    .orderBy("source_key")
    .limit(128);
  if (databaseDriver(db) === "sqlite") return batch.execute();
  const locked = batch.forUpdate();
  const { rows } = await sql<{ source_kind: string; source_key: string }>`
    with claimed as (${skipLocked ? locked.skipLocked() : locked})
    delete from search_fts_pending p using claimed c
    where p.source_kind=c.source_kind and p.source_key=c.source_key
    returning p.source_kind,p.source_key`.execute(db);
  return rows;
}

async function drain(db: DB, mode: "sync" | "skipLocked" | "rebuild") {
  const sqlite = databaseDriver(db) === "sqlite";
  for (;;) {
    // Consume only the claimed identities. Concurrent writes to other sources
    // remain queued. Any error rolls both the claim and the index changes back.
    const batch = await claimBatch(db, mode === "skipLocked");
    if (!batch.length) return;
    for (const kind of new Set(batch.map((row) => row.source_kind))) {
      const keys = batch
        .filter((row) => row.source_kind === kind)
        .map((row) => row.source_key);
      if (sqlite)
        await db
          .deleteFrom(PENDING_NAME)
          .where("source_kind", "=", kind)
          .where("source_key", "in", keys)
          .execute();
      const rows = await readSources(db, kind, keys);
      // FTS5 virtual tables do not support SQL UPSERT. Replace each batch in
      // the same transaction, leaving no entry for a removed source.
      const ids = sqlite ? await sqliteRowids(db, kind, keys) : null;
      if (!sqlite && mode !== "rebuild")
        await sql`delete from search_text_index where source_kind=${kind} and source_key in (${sql.join(keys)})`.execute(
          db,
        );
      if (!rows.length) continue;
      const target = sqlite
        ? sql`search_fts_docs (rowid,source_kind,source_key,title_tokens,body_tokens)`
        : sql`search_text_index (source_kind,source_key,title_text,body_text)`;
      const values = rows.map((row) => {
        const prefix = ids ? sql`${ids.get(row.id)!},` : sql``;
        return sql`(${prefix}${kind},${row.id},${tokenizeSearchText(row.title)},${tokenizeSearchText(row.body)})`;
      });
      await sql`insert into ${target} values ${sql.join(values)}`.execute(db);
    }
  }
}

export async function syncSearchFallbackIndex(db: DB) {
  if (databaseDriver(db) === "postgres" && !db.isTransaction) {
    const pending = await transact(db, async (tx) => {
      await drain(tx, "skipLocked");
      return tx
        .selectFrom(PENDING_NAME)
        .select("source_key")
        .limit(1)
        .executeTakeFirst();
    });
    // Another worker may still own a visible edit. Commit our claims before
    // waiting on theirs, then read a fresh snapshot even if they rolled back.
    if (!pending) return;
  }
  return transact(db, (tx) => drain(tx, "sync"));
}

/** Only first install and explicit maintenance scan the canonical sources. */
export async function rebuildSearchFallbackIndex(db: DB) {
  return transact(db, async (tx) => {
    const index = databaseDriver(tx) === "sqlite" ? FTS_NAME : PG_INDEX;
    // Serialize with queue writers, claims and other rebuilds before clearing
    // the index. Ordinary consumers can still claim disjoint batches together.
    if (index === PG_INDEX)
      await sql`lock table search_fts_pending in share row exclusive mode`.execute(
        tx,
      );
    await sql`delete from ${sql.table(index)}`.execute(tx);
    await tx.deleteFrom(PENDING_NAME).execute();
    await sql`insert into search_fts_pending (source_kind,source_key)
      select kind,id from resources union all select 'file',id from file_items where deleted_at is null`.execute(
      tx,
    );
    await drain(tx, "rebuild");
  });
}
