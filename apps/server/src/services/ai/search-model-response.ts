/** Shared by search models whose only billable units are input tokens. */
export async function readSearchModelResponse(
  res: Response,
  maxBytes: number,
  reportTokens: (input: number, raw: Record<string, number>) => void,
) {
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new Error("Search model request failed");
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body as any) {
    size += part.byteLength;
    if (size > maxBytes) throw new Error("Oversized search model response");
    parts.push(part);
  }
  const data = JSON.parse(Buffer.concat(parts).toString());
  // Preserve only numeric usage fields. A vendor may echo arbitrary input
  // elsewhere in the response, including inside its usage envelope.
  const raw: Record<string, number> = {};
  for (const key of ["prompt_tokens", "input_tokens", "total_tokens"]) {
    const value = data.usage?.[key];
    if (Number.isSafeInteger(value) && value >= 0 && value <= 2147483647)
      raw[key] = value;
  }
  const tokens = raw.prompt_tokens ?? raw.input_tokens ?? raw.total_tokens;
  if (tokens !== undefined) reportTokens(tokens, raw);
  return data;
}
