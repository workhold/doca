import { z } from "zod";

const attachment = z.object({
  localId: z.string(), name: z.string(), mime: z.string(), size: z.number().nonnegative(),
  uri: z.string().optional(), sourceFileId: z.string().optional(),
  uploaded: z.object({
    id: z.string(), filename: z.string(), mime: z.string(), size: z.number().nonnegative(),
    extractStatus: z.enum(["pending", "ready", "failed"]),
  }).optional(),
});
const reference = z.object({ resourceId: z.string(), label: z.string(), format: z.string() });
const folder = z.object({ kind: z.literal("folder"), id: z.string(), name: z.string() });
const approvals = z.object({ create: z.boolean().optional(), modify: z.boolean().optional(), delete: z.boolean().optional() });
const folderContext = z.object({ type: z.enum(["folder", "system", "document"]), id: z.string() });
const composer = z.object({
  text: z.string(), attachments: z.array(attachment), references: z.array(reference), folders: z.array(folder),
});
const turn = composer.extend({
  id: z.string(), modelId: z.string(), currentResourceId: z.string().optional(), currentFolder: folderContext.optional(),
  webSearch: z.boolean(), skillIds: z.array(z.string()), skipApprovals: approvals, retryOf: z.string().optional(),
  status: z.enum(["waiting", "sending", "failed"]), error: z.string().optional(),
});
const draft = composer.extend({ turns: z.array(turn) });
const snapshot = z.strictObject({ version: z.literal(1), draft });

export type ChatReference = z.infer<typeof reference>;
export type ChatFolder = z.infer<typeof folder>;
export type AiFolderContext = z.infer<typeof folderContext>;
export type ApprovalOptions = z.infer<typeof approvals>;
export type OutgoingTurn = z.infer<typeof turn>;
export type AiDraft = z.infer<typeof draft>;

export const emptyAiDraft: AiDraft = { text: "", attachments: [], references: [], folders: [], turns: [] };

export function writeDraftSnapshot(value: AiDraft) {
  return JSON.stringify(snapshot.parse({ version: 1, draft: value }));
}

export function readDraftSnapshot(value: string): AiDraft {
  const { draft } = snapshot.parse(JSON.parse(value));
  return {
    ...draft,
    // After a process exit, the sender must check this ID with the server before retrying.
    turns: draft.turns.map((item) => item.status === "sending" ? { ...item, status: "waiting" } : item),
  };
}

export function moveTurnToFront(draft: AiDraft, id: string): AiDraft {
  const next = draft.turns.find((item) => item.id === id);
  if (!next || next.status === "sending") return draft;
  return {
    ...draft,
    turns: [{ ...next, status: "waiting", error: undefined }, ...draft.turns.filter((item) => item.id !== id)],
  };
}

export function verifyAcceptedTurn(
  turn: OutgoingTurn,
  job: { model_id?: string | null },
  message?: {
    text: string;
    attachments?: { id: string }[];
    references?: ChatReference[];
    explorer?: ChatFolder[];
  },
) {
  if (turn.modelId !== job.model_id) return "conflict";
  // A formal retry resumes the original request on the server without a new user message.
  if (turn.retryOf) return "accepted";
  if (!message) return "unverified";
  const files = message.attachments ?? [];
  const references = message.references ?? [];
  const folders = message.explorer ?? [];
  return message.text === turn.text &&
    files.length === turn.attachments.length && files.every(({ id }, i) => id === turn.attachments[i]?.uploaded?.id) &&
    references.length === turn.references.length && references.every(({ resourceId, label, format }, i) => {
      const ref = turn.references[i];
      return resourceId === ref?.resourceId && label === ref.label && format === ref.format;
    }) &&
    folders.length === turn.folders.length && folders.every(({ kind, id, name }, i) => {
      const folder = turn.folders[i];
      return kind === folder?.kind && id === folder.id && name === folder.name;
    }) ? "accepted" : "conflict";
}
