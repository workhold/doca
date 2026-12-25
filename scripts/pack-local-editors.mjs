import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { resolve, relative } from "node:path";

// Run after building each of the five independent checkouts. Never publish.
const paths = process.argv.slice(2);
if (paths.length !== 5)
  throw Error("Pass the Slate, Sheet, Markdown, Slides and Canvas directories");
const expected = new Set(
  ["slate", "sheet", "markdown", "slides", "canvas"].map(
    (name) => "@smartdoca/" + name,
  ),
);
const output = resolve("artifacts/verification/editor-boundaries/packages");
mkdirSync(output, { recursive: true });
const conversionPath = "packages/editor-conversion/package.json";
const conversion = JSON.parse(readFileSync(conversionPath, "utf8"));
const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const workspacePath = "pnpm-workspace.yaml";
const workspace = readFileSync(workspacePath, "utf8").replace(
  /  # Begin local editor archives[\s\S]*?  # End local editor archives\n/g,
  "",
);
if (!/^overrides:$/m.test(workspace)) throw Error("Missing pnpm overrides");
const archives = [];
for (const cwd of paths) {
  const { name } = JSON.parse(
    readFileSync(resolve(cwd, "package.json"), "utf8"),
  );
  if (!expected.delete(name)) throw Error("Unexpected editor " + name);
  const [archive] = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", output],
      { cwd, encoding: "utf8" },
    ),
  );
  if (!archive.files.some((f) => f.path.startsWith("dist/")))
    throw Error("Build " + name + " before packing");
  const file = resolve(output, archive.filename);
  const hash = createHash("sha256")
    .update(readFileSync(file))
    .digest("hex")
    .slice(0, 16);
  const target = file.replace(/\.tgz$/, "-" + hash + ".tgz");
  renameSync(file, target);
  manifest.dependencies[name] = archive.version;
  if (name in conversion.dependencies)
    conversion.dependencies[name] = archive.version;
  archives.push(
    "  '" +
      name +
      "@" +
      archive.version +
      "': 'file:" +
      relative(process.cwd(), target) +
      "'",
  );
  console.log(name, archive.version, hash);
}
writeFileSync("package.json", JSON.stringify(manifest, null, 2) + "\n");

writeFileSync(conversionPath, JSON.stringify(conversion, null, 2) + "\n");

const block = [
  "overrides:",
  "  # Begin local editor archives",
  ...archives.sort(),
  "  # End local editor archives",
].join("\n");
writeFileSync(workspacePath, workspace.replace(/^overrides:$/m, block));
