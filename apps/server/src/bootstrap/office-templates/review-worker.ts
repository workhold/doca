import { convert } from "./convert.js";
import type { OfficeReview } from "@core/workflows/office-publication.js";

// One request per process. Never receive an account credential or a filesystem path.
process.once(
  "message",
  async ({ name, bytes }: { name: string; bytes: Buffer }) => {
    try {
      const {
        title,
        format,
        content,
        assets,
        warnings,
        preview,
        layout,
        sha256,
      } = await convert(name, bytes);
      const review: OfficeReview = {
        title,
        format,
        content,
        preview,
        layout,
        sha256,
        assets: assets.map((asset) => ({
          ...asset,
          bytes: asset.bytes.toString("base64"),
        })),
        warnings,
      };
      process.send!({ review });
    } catch (error) {
      // Avoid exposing stack traces or arbitrary file contents from a parser.
      const message = error instanceof Error ? error.message : "";
      const reason = /external relationship/i.test(message)
        ? "external"
        : /image|media|resource/i.test(message)
          ? "media"
          : /exceeds|oversized|limit|过大|不能超过/i.test(message)
            ? "size"
            : "invalid";
      process.send!({ reason });
    }
  },
);
