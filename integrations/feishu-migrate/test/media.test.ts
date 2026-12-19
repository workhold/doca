import { describe, expect, it } from "vitest";
import {
  mediaReferences,
  replaceMediaReferences,
} from "../src/convert/media.js";

describe("media references", () => {
  const content = {
    schemaVersion: 2,
    children: [
      { id: "i", type: "image", path: "feishu-media:image-token" },
      { id: "v", type: "video", path: "feishu-video:video-token" },
      { id: "a", type: "attachment", path: "feishu-file:file-token" },
    ],
  };

  it("collects image, video and file markers", () => {
    expect([...mediaReferences(content)].sort()).toEqual([
      "feishu-file:file-token",
      "feishu-media:image-token",
      "feishu-video:video-token",
    ]);
  });

  it("replaces video markers like other assets", () => {
    const replaced = replaceMediaReferences(
      content,
      new Map([
        ["feishu-media:image-token", "asset-image"],
        ["feishu-video:video-token", "asset-video"],
        ["feishu-file:file-token", "asset-file"],
      ]),
    ) as { children: { path?: string }[] };
    expect(replaced.children.map((node) => node.path)).toEqual([
      "asset-image",
      "asset-video",
      "asset-file",
    ]);
  });
});
