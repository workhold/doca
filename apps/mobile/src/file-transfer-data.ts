export type TransferProgress = {
  processed: number;
  total: number;
  name: string;
};

export type TransferFailure = { name: string; reason: unknown };

export async function transferFileBatch<File extends { name: string }, Result>(
  files: readonly File[],
  transfer: (file: File, index: number) => Promise<Result>,
  progress: (value: TransferProgress) => void,
  signal: AbortSignal,
) {
  const completed: Result[] = [];
  const failures: TransferFailure[] = [];
  for (const [index, file] of files.entries()) {
    if (signal.aborted) break;
    progress({ processed: index, total: files.length, name: file.name });
    try {
      completed.push(await transfer(file, index));
    } catch (reason) {
      if (!signal.aborted) failures.push({ name: file.name, reason });
    }
  }
  return { completed, failures };
}

function utf8Length(character: string) {
  const code = character.codePointAt(0)!;
  return code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
}

function fitFileName(value: string, limit: number) {
  let output = "";
  for (const character of value) {
    limit -= utf8Length(character);
    if (limit < 0) break;
    output += character;
  }
  return output;
}

export function exportFileNames(names: readonly string[]) {
  const used = new Set<string>();
  return names.map((name) => {
    // Each export entry is a single local filename, independent of its Doca path.
    const base = name.replace(/[\\/:*?"<>|\x00-\x1f\ud800-\udfff]/gu, "_").trim().replace(/[. ]+$/, "") || "file";
    const dot = base.lastIndexOf(".");
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const extension = dot > 0 ? base.slice(dot) : "";
    let candidate: string;
    let key: string;
    let copy = 1;
    do {
      const suffix = copy === 1 ? "" : ` (${copy})`;
      const ext = fitFileName(extension, 254 - suffix.length);
      const extBytes = Array.from(ext).reduce((total, character) => total + utf8Length(character), 0);
      const basename = fitFileName(stem, 255 - suffix.length - extBytes) || "f";
      candidate = basename + suffix + ext;
      key = candidate.normalize("NFC").toLowerCase();
      copy++;
    } while (used.has(key));
    used.add(key);
    return candidate;
  });
}
