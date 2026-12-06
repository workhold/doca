import { expect, test } from "vitest";
import {
  emptyAiDraft,
  moveTurnToFront,
  readDraftSnapshot,
  verifyAcceptedTurn,
  writeDraftSnapshot,
  type OutgoingTurn,
} from "../apps/mobile/src/ai-draft-data.js";

const turn: OutgoingTurn = {
  id: "request",
  text: "Read these sources",
  modelId: "fixtures",
  webSearch: false,
  skillIds: ["summary"],
  skipApprovals: { create: true },
  currentFolder: { type: "folder", id: "parent" },
  attachments: [{
    localId: "copy",
    name: "notes.txt",
    mime: "text/plain",
    size: 9,
    uploaded: { id: "asset", filename: "notes.txt", mime: "text/plain", size: 9, extractStatus: "ready" },
  }],
  folders: [{ kind: "folder", id: "related", name: "Related" }],
  references: [{ resourceId: "doc", label: "Main note", format: "markdown" }],
  status: "sending",
};

test("a reopened mobile draft retries an interrupted send with its original ID and sources", () => {
  const original = { ...emptyAiDraft, text: "Next draft", turns: [turn] };
  const restored = readDraftSnapshot(writeDraftSnapshot(original));
  expect(restored).toEqual({ ...original, turns: [{ ...turn, status: "waiting" }] });
  expect(() => readDraftSnapshot('{"version":2,"draft":{}}')).toThrow();
  expect(() => readDraftSnapshot('{"version":1,"draft":{"text":"partial"}}')).toThrow();
});

test("promotion keeps the other waiting turns in order and leaves the composer intact", () => {
  const later = { ...turn, id: "later", status: "waiting" as const };
  const failed = { ...turn, id: "retry", status: "failed" as const, error: "Network error" };
  const draft = { ...emptyAiDraft, text: "Another note", turns: [turn, later, failed] };
  expect(moveTurnToFront(draft, turn.id)).toBe(draft);
  expect(moveTurnToFront(draft, failed.id)).toEqual({
    ...draft,
    turns: [{ ...failed, status: "waiting", error: undefined }, turn, later],
  });
});

test("mobile recovery keeps queued content until the accepted job and its inputs can be verified", () => {
  const job = { model_id: turn.modelId };
  const message = { text: turn.text, attachments: [{ id: "asset" }], references: turn.references, explorer: turn.folders };
  expect(verifyAcceptedTurn(turn, job, message)).toBe("accepted");
  expect(verifyAcceptedTurn(turn, job)).toBe("unverified");
  expect(verifyAcceptedTurn(turn, job, { ...message, attachments: [] })).toBe("conflict");
  expect(verifyAcceptedTurn(turn, job, { ...message, text: "Different message" })).toBe("conflict");
  expect(verifyAcceptedTurn(turn, { model_id: "other" }, message)).toBe("conflict");
  expect(verifyAcceptedTurn({ ...turn, retryOf: "original" }, job)).toBe("accepted");
});
