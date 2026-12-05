import type { ImageSource } from "expo-image";
import type { Session } from "./session";

export function assetImageSource(session: Pick<Session, "origin" | "token">, id: string): ImageSource {
  // The direct download avoids a CDN redirect on requests carrying a bearer.
  return {
    uri: `${session.origin}/api/v1/assets/${encodeURIComponent(id)}/content?download=1`,
    headers: { Authorization: `Bearer ${session.token}` },
  };
}
