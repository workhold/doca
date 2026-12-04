export type ChatModelOptions<Model extends { id: string } = { id: string }> = {
  defaultModel: string;
  models: Model[];
  preferences?: { default_model?: string | null };
};

export function availableChatModel<Model extends { id: string }>(
  options: ChatModelOptions<Model> | undefined,
  ...selections: (string | null | undefined)[]
): Model | undefined {
  if (!options) return undefined;
  for (const id of [...selections, options.preferences?.default_model, options.defaultModel]) {
    const model = options.models.find((candidate) => candidate.id === id);
    if (model) return model;
  }
  return options.models[0];
}
