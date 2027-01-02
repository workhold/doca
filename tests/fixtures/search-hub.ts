import { type DB, transact } from "@db/index.js";
import { commitHubBinding } from "@core/modules/ai/hub.js";
import {
  addUnifiedModel,
  createUnifiedConnection,
  markUnifiedModelVerified,
  modelInput,
  type UnifiedSlot,
} from "@core/modules/ai/hub-unification.js";

// Isolated test configuration. Capability probes have separate HTTP tests;
// seed their successful verification through the same revision-checked writer.
export async function searchHubModel(
  db: DB,
  actor: string,
  slot: UnifiedSlot,
  name: string,
  options: {
    credential?: string;
    dimensions?: number;
    inputRate?: number;
    alias?: string;
    bind?: boolean;
  } = {},
) {
  const connection = await createUnifiedConnection(db, actor, {
    source: "direct",
    providerFamily: "compatible",
    protocol: "openai_compatible",
    origin: "http://127.0.0.1:11434",
    basePath: "/v1",
    credential: options.credential,
    name: "Synthetic",
  });
  const model = await addUnifiedModel(
    db,
    actor,
    modelInput.parse({
      connectionId: connection.id,
      upstreamModel: name,
      alias: options.alias ?? name,
      contextLimit: 128000,
      maxOutput: 1000,
      inputRate: options.inputRate,
      dimensions: slot === "embedding" ? (options.dimensions ?? 3) : undefined,
      capabilities: [slot],
    }),
  );
  await markUnifiedModelVerified(db, actor, model.id, 1, slot, 1);
  if (options.bind !== false)
    await transact(db, (tx) => commitHubBinding(tx, actor, slot, model.id, 0));
  return {
    id: model.id as string,
    connectionId: connection.id as string,
    runtimeId:
      slot === "embedding" || slot === "rerank"
        ? (model.id as string)
        : "hub:" + model.id + ":" + slot[0] + ":1",
  };
}
