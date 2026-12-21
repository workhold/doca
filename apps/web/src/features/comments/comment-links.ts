import { workspaceDocumentId } from "@web/features/documents/internal-document-id.js";

type Reference = { id: string; href: string };

// Consume a whole URL before checking its origin so a foreign URL's hash
// cannot be interpreted as a second, local link.
const address =
  /(?<![\w./:%?=#&-])(?:https?:\/\/|\/?#\/r\/)[^\s<>"'“”‘’（）「」【】，。；：！？、]+/giu;

export function commentLinks(text: string): (string | Reference)[] {
  const parts: (string | Reference)[] = [];
  let offset = 0;
  for (const match of text.matchAll(address)) {
    const raw = match[0].replace(/[.,;:!?)}\]]+$/, "");
    const id = workspaceDocumentId(raw);
    if (!id) continue;
    const hash = new URL(raw, location.origin).hash;
    if (match.index > offset) parts.push(text.slice(offset, match.index));
    parts.push({ id, href: hash });
    offset = match.index + raw.length;
  }
  if (offset < text.length) parts.push(text.slice(offset));
  return parts;
}
