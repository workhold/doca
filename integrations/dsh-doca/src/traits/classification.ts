/**
 * Classification of every Doca assistant tool the confirmation gate and the
 * ledger share. Covers the recorded 0.2.46 catalog and opt-in review tools.
 *
 * A tool missing from both tables classifies as `unknown` — deliberately
 * stricter than Doca: the catalog is dynamic, and a future tool must never
 * silently bypass confirmation. A contract test fails when the recorded
 * catalog grows a tool this table does not know.
 */

export type OperationClass =
  | 'read'
  | 'modify'
  | 'create'
  | 'move'
  | 'delete'
  | 'access'
  | 'external'
  | 'internal'
  | 'unknown'

/** Tools whose class is fixed regardless of arguments. */
const STATIC_CLASS: Readonly<Record<string, OperationClass>> = {
  // creation resources & templates — reads
  creation_resource_providers: 'read',
  creation_resource_retrieve: 'read',
  creation_resource_search: 'read',
  creation_resource_tags: 'read',
  material_collection_describe: 'read',
  material_collection_items: 'read',
  template_describe: 'read',
  template_read: 'read',
  // image understanding — reads
  image_view: 'read',
  image_scene_inspect: 'read',
  image_saved_candidates: 'read',
  image_revision_view: 'read',
  image_candidate_region_view: 'read',
  image_candidate_view: 'read',
  image_edit_preview: 'read',
  image_mask_view: 'read',
  image_mask_region_view: 'read',
  image_mask_geometry: 'read',
  // knowledge & documents — reads
  knowledge_search: 'read',
  document_exists: 'read',
  document_read: 'read',
  canvas_view: 'read',
  // Review grants are explicit. Posting may notify others. Resolving,
  // reopening and marking read each change existing state independently.
  resource_list: 'read',
  library_children: 'read',
  comment_list: 'read',
  comment_thread: 'read',
  notification_list: 'read',
  comment_create: 'create',
  comment_reply: 'create',
  comment_resolve: 'modify',
  comment_reopen: 'modify',
  notification_mark_read: 'modify',
  // files & attachments — reads
  file_browse: 'read',
  file_read: 'read',
  file_search: 'read',
  file_content: 'read',
  session_attachments: 'read',
  attachment_read: 'read',
  session_images: 'read',
  // Doca-internal bookkeeping, model interaction, passthroughs — internal
  load_skill: 'internal',
  web_fetch: 'internal',
  web_search: 'internal',
  ask_user: 'internal',
  image_show: 'internal',
  task_plan: 'internal',
  image_mask_refine: 'internal',
  image_mask_prepare: 'internal',
  file_upload_begin: 'internal',
  file_upload_chunk: 'internal',
  file_upload_abort: 'internal',
  // content edits — modify (deliberately not confirmed by default, like Doca's own assistant)
  note_write: 'modify',
  secret_write: 'modify',
  image_insert: 'modify',
  rich_text_edit: 'modify',
  markdown_edit: 'modify',
  canvas_edit: 'modify',
  presentation_edit: 'modify',
  spreadsheet_edit: 'modify',
  // one stricter-than-Doca row: password vault entries cannot be recovered
  secret_delete: 'delete',
  // one stricter-than-Doca row: reaches beyond Doca with vault credentials
  http_request: 'external',
  document_request_access: 'access',
  // creations
  material_import: 'create',
  file_download: 'create',
  file_create: 'create',
  canvas_export: 'create',
  document_create: 'create',
  file_upload_complete: 'create',
  // renames/moves/copies of existing resources
  resource_manage: 'move',
  // Doca 0.2.46 additions, absent from the 0.2.45 snapshot.
  // Paid generation and image re-composition create new assets -> create
  // (stricter: default confirmation): image_recompose and image_mask_compose
  // both publish the composed image as a new asset, like image_generate.
  // image_edit_saved_local_preview is a read-only view -> read; the mask
  // prepare/refine steps only produce receipts and diagnostics -> internal.
  image_export: 'create',
  image_recompose: 'create',
  image_mask_compose: 'create',
  image_generate: 'create',
  image_reference_generate: 'create',
  image_edit: 'create',
  image_edit_saved: 'create',
  image_edit_saved_local: 'create',
  image_edit_saved_local_preview: 'read',
}

/** Tools whose class depends on the `action` argument. */
const BY_ACTION: Readonly<Record<string, (action: string | undefined) => OperationClass>> = {
  image_batch: (action) => (action === 'requests' ? 'read' : 'create'),
  knowledge_book: (action) => {
    if (action === 'create') return 'create'
    if (action === 'command' || action === 'run' || action === 'release' || action === 'resolve_task') return 'modify'
    return 'read'
  },
  file_manage: (action) => (action === 'delete' ? 'delete' : 'move'),
  file_folder_manage: (action) => {
    if (action === 'create') return 'create'
    if (action === 'delete') return 'delete'
    return 'move'
  },
  page_state: (action) => (action === 'set' ? 'modify' : 'read'),
}

/**
 * The plugin's own transfer tools (registered via ctx.tools). Both create
 * something new: an upload creates a Doca file, a download creates a local
 * workspace file, so both ask in the structural and write modes.
 */
export const PLUGIN_TOOLS: Readonly<Record<string, OperationClass>> = {
  doca_put_files: 'create',
  doca_get_file: 'create',
}

/** Every Doca tool name this table knows, sorted — for the catalog contract test. */
export function classifiedDocaTools(): string[] {
  return [...Object.keys(STATIC_CLASS), ...Object.keys(BY_ACTION)].sort()
}

export function classifyCall(tool: string, input: Record<string, unknown>): OperationClass {
  const own = PLUGIN_TOOLS[tool]
  if (own !== undefined) return own
  const action = typeof input['action'] === 'string' ? (input['action'] as string) : undefined
  const byAction = BY_ACTION[tool]
  if (byAction !== undefined) return byAction(action)
  return STATIC_CLASS[tool] ?? 'unknown'
}
