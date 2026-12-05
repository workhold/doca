import type { AssistantLaunchDraft } from "@smartdoca/plugin-sdk/web";
import { useCallback, useSyncExternalStore } from "react";
import type { DraftAttachment } from "./ai-attachments";
import type { Session } from "./session";

export type ChatReference = AssistantLaunchDraft["references"][number];
export type ChatFolder = { kind: "folder"; id: string; name: string };
export type ApprovalOptions = { create?: boolean; modify?: boolean; delete?: boolean };

export type OutgoingTurn = {
  id: string;
  text: string;
  attachments: DraftAttachment[];
  references: ChatReference[];
  folders: ChatFolder[];
  modelId: string;
  currentResourceId?: string;
  webSearch: boolean;
  skillIds: string[];
  skipApprovals: ApprovalOptions;
  retryOf?: string;
  status: "waiting" | "sending" | "failed";
  error?: string;
};

type Draft = {
  text: string;
  attachments: DraftAttachment[];
  references: ChatReference[];
  folders: ChatFolder[];
  turns: OutgoingTurn[];
};
const empty: Draft = { text: "", attachments: [], references: [], folders: [], turns: [] };
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const notify = () => { for (const listener of listeners) listener(); };

export function clearAiDrafts() {
  if (!drafts.size) return;
  drafts.clear();
  notify();
}

export function forgetAiDraft(session: Session, id: string) {
  if (drafts.delete(draftKey(session, id))) notify();
}

function draftKey(session: Session, id: string) {
  return JSON.stringify([session.origin, session.token, id]);
}

export function useAiDraft(session: Session | null, id: string) {
  const key = session && id ? draftKey(session, id) : "";
  const read = useCallback(() => drafts.get(key) ?? empty, [key]);
  const draft = useSyncExternalStore(subscribe, read);
  const update = useCallback((change: (current: Draft) => Draft) => {
    if (!key) return;
    const previous = read();
    const next = change(previous);
    if (next === previous) return;
    drafts.set(key, next);
    notify();
  }, [key, read]);
  return { draft, read, update };
}
