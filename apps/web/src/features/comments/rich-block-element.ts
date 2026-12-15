export function richBlockElement(host: HTMLElement | null, blockId: string) {
  return host?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`) ?? null;
}
