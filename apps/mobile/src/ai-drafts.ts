import { queryOptions, useQuery } from "@tanstack/react-query";
import * as FS from "expo-file-system";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { emptyAiDraft, readDraftSnapshot, writeDraftSnapshot, type AiDraft } from "./ai-draft-data";
import { api } from "./api";
import { component, exclusive } from "./plugins/native-storage";
import { queryClient } from "./query-cache";
import type { Session } from "./session";

export type { ApprovalOptions, ChatFolder, ChatReference, OutgoingTurn } from "./ai-draft-data";

type DraftState = { draft: AiDraft; ready: boolean; error?: Error };
type Entry = { state: DraftState; saved: AiDraft; reading?: Promise<void>; writing?: Promise<void> };
const loading: DraftState = { draft: emptyAiDraft, ready: false };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const notify = () => { for (const listener of listeners) listener(); };
const snapshotFile = /^draft-\d{16}\.json$/;

function identityOptions(session: Session | null) {
  return queryOptions({
    queryKey: ["ai-draft-owner", session?.origin, session?.token],
    enabled: !!session,
    queryFn: async ({ signal }) => (await api<{ user: { id: string } }>("/me", { session, signal })).user.id,
  });
}

function directoryFor(session: Session, owner: string, id: string) {
  if (!FS.documentDirectory) throw new Error("AI draft storage unavailable");
  return `${FS.documentDirectory}ai-drafts/${component(session.origin)}/${component(owner)}/${component(id)}/`;
}

async function snapshots(directory: string) {
  const info = await FS.getInfoAsync(directory);
  return info.exists ? (await FS.readDirectoryAsync(directory)).filter((file) => snapshotFile.test(file)).sort() : [];
}

function startRead(directory: string, entry: Entry) {
  if (entry.reading) return;
  entry.reading = exclusive(directory, async () => {
    const latest = (await snapshots(directory)).at(-1);
    return latest ? readDraftSnapshot(await FS.readAsStringAsync(directory + latest)) : emptyAiDraft;
  }).then((draft) => {
    entry.saved = draft;
    entry.state = { draft, ready: true };
  }, (reason: Error) => {
    entry.state = { draft: emptyAiDraft, ready: false, error: reason };
  }).finally(() => {
    entry.reading = undefined;
    notify();
  });
}

async function save(directory: string, draft: AiDraft) {
  await exclusive(directory, async () => {
    const files = await snapshots(directory);
    const latest = files.at(-1);
    const revision = latest ? Number(latest.slice(6, -5)) + 1 : 1;
    if (!Number.isSafeInteger(revision)) throw new Error("AI draft revision limit reached");
    await FS.makeDirectoryAsync(directory, { intermediates: true });
    await FS.writeAsStringAsync(`${directory}pending`, writeDraftSnapshot(draft));
    // Publish to a new name so the previous committed draft survives an interrupted write.
    await FS.moveAsync({
      from: `${directory}pending`, to: `${directory}draft-${String(revision).padStart(16, "0")}.json`,
    });
    await Promise.all(files.map((file) => FS.deleteAsync(directory + file, { idempotent: true }).catch(() => undefined)));
  });
}

function commit(directory: string, entry: Entry) {
  if (entry.writing) return entry.writing;
  entry.writing = (async () => {
    while (entry.saved !== entry.state.draft) {
      const draft = entry.state.draft;
      await save(directory, draft);
      entry.saved = draft;
    }
    if (entry.state.error) {
      entry.state = { draft: entry.state.draft, ready: true };
      notify();
    }
  })().catch((reason: Error) => {
    entry.state = { ...entry.state, error: reason };
    notify();
    throw reason;
  }).finally(() => {
    entry.writing = undefined;
    if (!entry.state.error && entry.saved !== entry.state.draft) void commit(directory, entry).catch(() => undefined);
  });
  return entry.writing;
}

export function clearAiDrafts() {
  entries.clear();
  notify();
}

export async function forgetAiDraft(session: Session, id: string) {
  const owner = await queryClient.fetchQuery(identityOptions(session));
  const directory = directoryFor(session, owner, id);
  const entry = entries.get(directory);
  entries.delete(directory);
  notify();
  await entry?.writing?.catch(() => undefined);
  await exclusive(directory, () => FS.deleteAsync(directory, { idempotent: true }));
}

export function useAiDraft(session: Session | null, id: string) {
  const owner = useQuery(identityOptions(session));
  const directory = session && owner.data && id ? directoryFor(session, owner.data, id) : "";
  const getSnapshot = useCallback(() => entries.get(directory)?.state ?? loading, [directory]);
  const state = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    if (!directory || entries.has(directory)) return;
    const entry: Entry = { state: loading, saved: emptyAiDraft };
    entries.set(directory, entry);
    startRead(directory, entry);
  }, [directory]);
  const read = useCallback(() => getSnapshot().draft, [getSnapshot]);
  const update = useCallback((change: (draft: AiDraft) => AiDraft) => {
    const entry = entries.get(directory);
    if (!entry?.state.ready) return;
    const draft = change(entry.state.draft);
    if (draft === entry.state.draft) return;
    entry.state = { ...entry.state, draft };
    notify();
    void commit(directory, entry).catch(() => undefined);
  }, [directory]);
  const flush = useCallback(async () => {
    const entry = entries.get(directory);
    if (!entry?.state.ready) throw new Error("AI draft is not ready");
    do {
      await commit(directory, entry);
    } while (entry.saved !== entry.state.draft);
  }, [directory]);
  const retry = () => {
    const entry = entries.get(directory);
    if (owner.isError) void owner.refetch();
    else if (entry?.state.ready) void commit(directory, entry).catch(() => undefined);
    else if (entry) startRead(directory, entry);
  };
  return { draft: state.draft, ready: state.ready, error: owner.error ?? state.error, read, update, flush, retry };
}
