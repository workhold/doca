import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "vite";

/** Each worker builds privately. Publish complete files without clearing a live renderer. */
export async function ensureCanvasRendererBuilt(): Promise<void> {
  const output = resolve("apps/server/dist/canvas-render");
  await mkdir(output, { recursive: true });
  const staging = await mkdtemp(join(output, ".test-build-"));
  try {
    await build({
      configFile: "apps/server/canvas-render.vite.config.ts",
      logLevel: "silent",
      build: { outDir: staging },
    });
    for (const file of ["NotoSansSC-Regular.ttf", "sdk.js"])
      await rename(join(staging, file), join(output, file));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
