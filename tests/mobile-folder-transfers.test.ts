import { expect, test } from "vitest";
import { exportFileNames, transferFileBatch } from "../apps/mobile/src/file-transfer-data.js";

test("mobile exports use unique, portable names while preserving extensions", () => {
  const long = "文件📑".repeat(35) + ".md";
  const names = exportFileNames(["notes.txt", "Notes.txt", "../x:y", "..", long, long, "café.txt", "cafe\u0301.txt"]);
  expect(names.slice(0, 4)).toEqual(["notes.txt", "Notes (2).txt", ".._x_y", "file"]);
  expect(names[4]).toMatch(/\.md$/);
  expect(names[5]).toMatch(/ \(2\)\.md$/);
  expect(names.every((name) => Buffer.byteLength(name, "utf8") <= 255)).toBe(true);
  expect(names.slice(6)).toEqual(["café.txt", "cafe\u0301 (2).txt"]);
});

test("a batch preserves its successful files and reports the individual failure", async () => {
  const files = [{ name: "first" }, { name: "unavailable" }, { name: "last" }];
  const failure = new Error("permission denied");
  const progress: string[] = [];
  const result = await transferFileBatch(files, async (file) => {
    if (file.name === "unavailable") throw failure;
    return file.name;
  }, ({ processed, total, name }) => progress.push(`${processed}/${total} ${name}`), new AbortController().signal);
  expect(result).toEqual({ completed: ["first", "last"], failures: [{ name: "unavailable", reason: failure }] });
  expect(progress).toEqual(["0/3 first", "1/3 unavailable", "2/3 last"]);
});

test("a batch stops starting files when the folder or account is left", async () => {
  const controller = new AbortController();
  const progress: string[] = [];
  const result = await transferFileBatch([{ name: "first" }, { name: "later" }], async (file) => {
    controller.abort();
    return file.name;
  }, ({ name }) => progress.push(name), controller.signal);
  expect(result).toEqual({ completed: ["first"], failures: [] });
  expect(progress).toEqual(["first"]);
});
