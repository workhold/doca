import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { build, loadConfigFromFile, preview } from "vite";

const root = resolve(import.meta.dirname, "..");
const fixtures = resolve(root, "tests/fixtures");
const outDir = resolve(root, "artifacts/verification/desktop-pdf-preview-regression");
const webConfig = await loadConfigFromFile(
  { command: "build", mode: "production" },
  resolve(root, "apps/web/vite.config.ts"),
);
assert(webConfig);

await build({
  ...webConfig.config,
  root: fixtures,
  configFile: false,
  plugins: webConfig.config.plugins?.filter((plugin) =>
    !(plugin && "name" in plugin && plugin.name === "doca-offline-shell"),
  ),
  logLevel: "warn",
  build: {
    ...webConfig.config.build,
    outDir,
    emptyOutDir: true,
    rolldownOptions: { input: resolve(fixtures, "file-pdf-preview.html") },
  },
});

const server = await preview({
  configFile: false,
  root: fixtures,
  build: { outDir },
  preview: { host: "127.0.0.1", port: 0, strictPort: true },
});
const address = server.httpServer.address();
assert(address && typeof address === "object");

try {
  const browser = await chromium.launch({ executablePath: process.env.DOCA_QA_BROWSER });
  try {
    for (const missingUrlParse of [false, true]) {
      const page = await browser.newPage();
      try {
        await page.addInitScript((missingUrlParse) => {
          // WKWebView can expose getReader without async iteration.
          Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { value: undefined });
          // Chromium 119–125 exposes Promise.withResolvers before URL.parse.
          if (missingUrlParse) Reflect.deleteProperty(URL, "parse");
        }, missingUrlParse);
        let bytes: Buffer;
        await page.route("**/api/v1/files/items/preview-*/content", (route) =>
          route.fulfill({ contentType: "application/pdf", body: bytes }),
        );
        const examples = [
          ["ai-recognition/scan.pdf", ""],
          ["file-pdf-preview-text.pdf", "Doca PDF text fixture"],
        ] as const;
        for (const [index, [file, expectedText]] of examples.entries()) {
          bytes = await readFile(resolve(fixtures, file));
          if (index === 0) await page.goto(`http://127.0.0.1:${address.port}/file-pdf-preview.html`);
          else await page.getByRole("button", { name: "Open another PDF" }).click();
          assert.equal(await page.evaluate(() => typeof ReadableStream.prototype[Symbol.asyncIterator]), "undefined");
          for (const slot of ["sidebar", "dialog"]) {
            const preview = page.locator(`[data-pdf-preview="${slot}"][data-pdf-index="${index}"]`);
            const failure = preview.locator(".ofv-pdf-error,.ofv-fallback");
            const layer = preview.locator(".ofv-pdf-text-layer");
            await failure.or(layer).first().waitFor();
            assert.equal(await failure.count(), 0, `${file} ${slot}`);
            if (expectedText) assert.equal((await layer.textContent())?.trim(), expectedText);
            const painted = await preview.locator("canvas.ofv-pdf-page").evaluate((canvas: HTMLCanvasElement) => {
              const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
              for (let i = 0; i < pixels.length; i += 4) {
                if (pixels[i + 3] === 255 && Math.min(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) < 200) return true;
              }
              return false;
            });
            assert(painted, `No non-white pixels in ${file} ${slot}`);
          }
          console.log(`PASS ${file} in both previews${missingUrlParse ? " with URL.parse absent at startup" : ""}`);
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
