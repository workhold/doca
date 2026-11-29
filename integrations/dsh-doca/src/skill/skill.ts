/** Bundled DSH skill `doca`: tells the model how to call Doca through the MCP meta-tools. */

export const DOCA_SKILL = {
  name: 'doca',
  description: 'How to operate Doca from DeepSeek Harness: when to use Doca tools versus DSH file tools, confirmation, context expiry, and file transfer.',
  source: 'runtime',
  content: `# Doca in DeepSeek Harness

Use Doca's MCP tools for documents, knowledge, files, and folders that live in the user's Doca site. Use DSH's own file tools for files that live in the session workspace.

## Call sequence

1. Open an execution context with \`doca_tools\`. Put the whole task in \`purpose\`.
2. Fetch schemas with \`doca_describe_tools\` only for the next operation.
3. Load a SKILL with \`doca_load_skill\` before editing a format you have not edited in this context.
4. Call \`doca_call\` one tool at a time with a fresh UUID \`requestId\`.
5. Close the context with \`doca_context_close\` when finished.

Personal services omit \`userId\`. Company services must send the configured user UUID on every call.

## Confirmation

Create, move, and delete operations ask the user first; saving a file into the workspace counts as a create. A rejection is final for that call — do not rephrase and retry the same write. Reads never ask.

## Context expiry

Contexts idle out after 15 minutes and belong to one server instance. If a call returns that the context is unavailable, open a new one and inspect what already exists; do not assume an in-flight write completed.

## File transfer

- Workspace → Doca: \`doca_put_files\` with workspace-relative paths. Do not assemble \`file_upload_begin\` / \`chunk\` / \`complete\` yourself.
- Doca → workspace: \`doca_get_file\`. It asks the user before saving and never replaces an existing file; when \`path\` is omitted the file lands under the configured download directory. This version writes UTF-8 text only. Binary files come back as \`kind: "binary"\` with the Doca file id — tell the user to open that id in Doca.

Both tools accept workspace-relative paths only. Files over 20 MiB are rejected before upload or download. A cancelled or failed upload is aborted; Doca will not keep a half-written file.

## Honesty

Do not claim a document or file is saved until the tool result is successful. If Doca is unreachable, say so; do not invent document contents. If Doca tools are missing from the tool list, the user connects from the Doca tab. Do not ask for or handle their password.
`,
} as const
