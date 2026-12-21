import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const fromPackage = (name) => fileURLToPath(new URL(name, import.meta.url));
const json = async (name) => JSON.parse(await readFile(fromPackage(name), "utf8"));
const [metadata, manifest] = await Promise.all([json("package.json"), json("manifest.json")]);
if (metadata.version !== manifest.version) throw new Error("Plugin and manifest versions differ");
await build({
  entryPoints: [fromPackage("src/server.ts")],
  outfile: fromPackage(metadata.doca.server),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
});
