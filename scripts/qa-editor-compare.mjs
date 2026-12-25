// Usage: node scripts/qa-editor-compare.mjs <baseline capture> <candidate capture>
// Report every changed pixel, including small rasterization differences.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import sharp from "sharp";

const roots = process.argv.slice(2);
if (roots.length !== 2)
  throw Error("Pass the baseline and candidate capture directories");
const [before, after] = await Promise.all(
  roots.map(async (root) =>
    JSON.parse(await readFile(join(root, "results.json"), "utf8")),
  ),
);
const keys = Object.keys(before.records).sort();
if (!keys.length || !isDeepStrictEqual(keys, Object.keys(after.records).sort()))
  throw Error("Capture sets are empty or differ");
if (
  before.errors.length ||
  after.errors.length ||
  !isDeepStrictEqual(before.passed, after.passed)
)
  throw Error(
    "Check browser errors and interaction outcomes before comparing captures",
  );

const results = [];
for (const name of keys) {
  if (!/^[a-z0-9_-]+$/i.test(name)) throw Error("Invalid capture name");
  const a = before.records[name],
    b = after.records[name];
  if (!a.layout.length || !b.layout.length)
    throw Error("Missing layout data for " + name);
  const mismatches = Object.keys(a).filter(
    (k) => !isDeepStrictEqual(a[k], b[k]),
  );
  if (mismatches.length) {
    const index = a.layout.findIndex(
      (element, i) => !isDeepStrictEqual(element, b.layout[i]),
    );
    console.error(name, mismatches, {
      index,
      before: a.layout[index],
      after: b.layout[index],
    });
  }
  const [oldImage, newImage] = await Promise.all(
    roots.map((root) =>
      sharp(join(root, name + ".png"))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true }),
    ),
  );
  const { width, height } = oldImage.info;
  if (width !== newImage.info.width || height !== newImage.info.height)
    throw Error("Mismatched dimensions for " + name);
  let pixels = 0,
    maxDelta = 0;
  for (let i = 0; i < oldImage.data.length; i += 4) {
    let delta = 0;
    for (let c = i; c < i + 4; c++)
      delta = Math.max(delta, Math.abs(oldImage.data[c] - newImage.data[c]));
    if (delta) {
      pixels++;
      maxDelta = Math.max(maxDelta, delta);
    }
  }
  results.push({
    name,
    width,
    height,
    layout: a.layout.length,
    controls: a.controls.length,
    properties: a.properties.length,
    mismatches,
    pixels,
    maxDelta,
  });
}
console.log(JSON.stringify(results, null, 2));
if (results.some((r) => r.mismatches.length || r.pixels)) process.exitCode = 1;
