import type { Actor } from "@core/modules/identity/passwords.js";
import type { AssistantAttributionBase } from "@core/modules/ai/usage.js";
import { z } from "zod";

export const maxRagChars = 24_000;
export const ragInput = z
  .object({
    query: z.string().trim().min(1).max(500),
    mode: z.enum(["auto", "keyword", "ai"]).default("auto"),
    sourceKind: z.enum(["document", "file"]).optional(),
    limit: z.number().int().min(1).max(20).default(8),
    maxChunksPerSource: z.number().int().min(1).max(8).default(3),
    includeNeighbors: z.boolean().default(false),
  })
  .strict();

export const ragReference = z
  .object({
    sourceKind: z.enum(["document", "file"]),
    sourceId: z.string().min(1).max(128),
    anchor: z
      .object({
        heading: z.string().max(256),
        ordinal: z.number().int().min(0).max(39),
        content_hash: z.string().regex(/^[a-f0-9]{64}$/),
        fingerprint: z.string().regex(/^[a-f0-9]{16}$/),
      })
      .strict(),
  })
  .strict();

export type RagInput = z.infer<typeof ragInput>;
const sourceIds = z.array(z.string().min(1).max(128)).max(100);
export const ragQuestion = ragInput
  .pick({ query: true, mode: true })
  .extend({ documentIds: sourceIds.optional(), fileIds: sourceIds.optional() })
  .strict()
  .refine(
    ({ documentIds, fileIds }) =>
      (documentIds === undefined) === (fileIds === undefined),
  );
export type RagQuestion = z.infer<typeof ragQuestion>;
export type RagReference = z.infer<typeof ragReference>;
export type RagScope = { documentIds?: string[]; fileIds?: string[] };
export type RagChunk = RagReference & {
  title: string;
  text: string;
  score: number | null;
  neighbor: boolean;
  format: string;
};
export interface RagService {
  retrieve(
    actor: Actor,
    input: RagInput,
    scope?: RagScope,
    execution?: {
      beforeSharing: (items: RagChunk[]) => Promise<void>;
      jobId?: string;
      attribution?: AssistantAttributionBase;
    },
  ): Promise<{ items: RagChunk[] }>;
  resolve(actor: Actor, ref: RagReference, scope?: RagScope): Promise<RagChunk>;
}

export type AnswerEvent =
  | { type: "progress"; stage: "retrieving" | "generating" }
  | { type: "delta"; text: string }
  | {
      type: "done";
      citations: (RagReference & { title: string; index: number })[];
    };

export interface QueryableRagService extends RagService {
  query(
    actor: Actor,
    question: RagQuestion,
    signal: AbortSignal,
    attribution?: AssistantAttributionBase,
  ): AsyncIterable<AnswerEvent>;
}
