import { expect, it } from "vitest";
import { embeddingPhase } from "@core/modules/ai/embedding-rebuild.js";

it("serves the old space until swap intent and fails closed on unknown journal states", () => {
  for (const state of ["queued", "building"]) {
    expect(embeddingPhase(state)).toEqual({
      readsPaused: false,
      writesPaused: false,
    });
  }
  for (const state of ["cancelling", "draining"]) {
    expect(embeddingPhase(state)).toEqual({
      readsPaused: false,
      writesPaused: true,
    });
  }
  for (const state of ["swapping", "verifying", "ambiguous", "future-state"]) {
    expect(embeddingPhase(state)).toEqual({
      readsPaused: true,
      writesPaused: true,
    });
  }
});
