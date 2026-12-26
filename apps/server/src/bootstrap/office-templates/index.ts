import { openSync, writeFileSync, fsyncSync, closeSync } from "node:fs";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { preflight } from "./batch.js";
import { plugin, publish } from "./publish.js";

async function main() {
  const { values: v } = parseArgs({
    options: {
      input: { type: "string" },
      review: { type: "string" },
      publish: { type: "string" },
      origin: { type: "string" },
      "session-file": { type: "string" },
      receipt: { type: "string" },
    },
  });
  if (!v.input || !(v.review || v.publish) || (v.review && v.publish))
    throw Error(
      "Use --input DIR with --review NEW_DIR or --publish DIGEST --origin HTTPS_ORIGIN --session-file FILE --receipt NEW_FILE",
    );
  const { items, report, approval } = await preflight(v.input);
  if (v.review) {
    await mkdir(v.review, { mode: 0o700 });
    for (const [index, item] of items.entries()) {
      await writeFile(
        join(v.review, String(index + 1) + ".webp"),
        Buffer.from(item.preview.split(",")[1]!, "base64"),
        { flag: "wx", mode: 0o600 },
      );
    }
    await writeFile(
      join(v.review, "report.json"),
      JSON.stringify({ report, approval }, null, 2),
      { flag: "wx", mode: 0o600 },
    );
    console.log(
      "Review the warnings and covers before publishing. Batch SHA-256",
      approval,
    );
    return;
  }
  if (v.publish !== approval)
    throw Error("Review digest mismatch. Run preflight again.");
  if (!v.origin || !v["session-file"] || !v.receipt)
    throw Error("Missing publication options");
  const call = plugin(
    v.origin,
    (await readFile(v["session-file"], "utf8")).trim(),
  );
  const fd = openSync(v.receipt, "wx", 0o600);
  function record(event: object) {
    writeFileSync(fd, JSON.stringify(event) + "\n");
    fsyncSync(fd);
  }
  try {
    record({ event: "start", origin: v.origin, approval });
    await publish(items, call, record);
    record({ event: "complete", count: items.length });
    console.log("System templates created", items.length);
  } finally {
    closeSync(fd);
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Import failed");
  process.exitCode = 1;
});
