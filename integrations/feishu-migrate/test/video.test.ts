import { describe, expect, it } from "vitest";
import { degradeVideos } from "../src/convert/video.js";

describe("degradeVideos", () => {
  it("turns video nodes into downloadable attachments", () => {
    const result = degradeVideos({
      schemaVersion: 2,
      children: [
        {
          id: "v",
          type: "video",
          path: "asset-video",
          name: "演示.mp4",
          children: [{ text: "" }],
        },
      ],
    }) as {
      content: {
        children: {
          type: string;
          name?: string;
          path?: string;
          children?: { text?: string }[];
        }[];
      };
      count: number;
    };
    expect(result.count).toBe(1);
    expect(result.content.children[0]).toMatchObject({
      type: "attachment",
      name: "演示.mp4",
      path: "asset-video",
    });
    expect(result.content.children[0]?.children).toEqual([{ text: "" }]);
  });

  it("leaves other media untouched", () => {
    const result = degradeVideos({
      children: [{ id: "i", type: "image", path: "asset-image" }],
    }) as { count: number };
    expect(result.count).toBe(0);
  });
});
