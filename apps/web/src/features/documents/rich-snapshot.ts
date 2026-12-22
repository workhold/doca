import { createContext, useContext, useSyncExternalStore } from "react";
import type { MessageKey } from "@doca/i18n";
import { api } from "@web/shared/api.js";

// The header and editor are siblings. Subscribe only the open history panel,
// so typing and ACKs don't re-render the entire workspace.
export function createRichSnapshotState() {
  let waiting: MessageKey | null = "editor.sync.connecting";
  let saving = false;
  let revision = 0;
  let status: { waiting: MessageKey | null; revision: number } = {
    waiting,
    revision,
  };
  const listeners = new Set<() => void>();
  function publish() {
    const reason = saving ? "record.snapshotSaving" : waiting;
    if (reason === status.waiting && revision === status.revision) return;
    status = { waiting: reason, revision };
    listeners.forEach((notify) => notify());
  }
  return {
    get: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next: MessageKey | null) {
      waiting = next;
      publish();
    },
    // The panel can open while a keyboard request is in flight.
    save(id: string) {
      if (waiting || saving) return;
      saving = true;
      publish();
      return api(`/resources/${id}/versions`, "POST")
        .then(() => {
          revision++;
        })
        .finally(() => {
          saving = false;
          publish();
        });
    },
  };
}

export const RichSnapshotContext = createContext(createRichSnapshotState());

export function useRichSnapshotStatus() {
  const state = useContext(RichSnapshotContext);
  const status = useSyncExternalStore(state.subscribe, state.get);
  return { ...status, save: state.save };
}
