import { diffArrays } from "diff";
import { collectGraphemes } from "unicode-segmenter/grapheme";

export type DiffLine = { number: number; text: string };
export type DiffRow =
  | { skipped: number }
  | {
      before?: DiffLine;
      after?: DiffLine;
      marks?: ReturnType<typeof inlineDiff>;
    };

// Keep emoji sequences and combining characters intact in inline highlights.
function inlineDiff(before: string, after: string) {
  return diffArrays(collectGraphemes(before), collectGraphemes(after), {
    maxEditLength: 128,
    timeout: 8,
  })?.map((part) => ({
    value: part.value.join(""),
    removed: part.removed,
    added: part.added,
  }));
}

// Bound both edit search and rendered output. A null result offers complete
// original previews instead of presenting a truncated diff as the full change.
export function historyDiff(before: string, after: string) {
  const rows: DiffRow[] = [];
  let added = 0,
    removed = 0;
  if (before === after) return { rows, added, removed };
  if (before.length + after.length > 2_000_000) return null;
  const lines = (text: string) => (text === "" ? [] : text.split("\n", 50_001));
  const oldLines = lines(before),
    newLines = lines(after);
  if (oldLines.length > 50_000 || newLines.length > 50_000) return null;
  const changes = diffArrays(oldLines, newLines, {
    maxEditLength: 1500,
    timeout: 100,
  });
  if (!changes) return null;

  let left = 1,
    right = 1;
  const deadline = performance.now() + 60;
  let remainingMarks = 4000;
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i]!;
    if (!change.added && !change.removed) {
      // Keep two lines of context on either side of a change.
      const head = i === 0 ? 0 : 2;
      const tail = i === changes.length - 1 ? 0 : 2;
      const skipped = change.count - head - tail;
      for (let j = 0; j < change.count;) {
        if (j === head && skipped > 1) {
          rows.push({ skipped });
          left += skipped;
          right += skipped;
          j += skipped;
        } else {
          const text = change.value[j++]!;
          rows.push({
            before: { number: left++, text },
            after: { number: right++, text },
          });
        }
      }
      continue;
    }
    const deleted = change.removed ? change.value : [];
    const inserted = change.added
      ? change.value
      : changes[i + 1]?.added
        ? changes[++i]!.value
        : [];
    removed += deleted.length;
    added += inserted.length;
    for (let j = 0; j < Math.max(deleted.length, inserted.length); j++) {
      const a = deleted[j],
        b = inserted[j];
      const marks =
        a &&
        b &&
        a.length + b.length <= 12_000 &&
        remainingMarks > 0 &&
        performance.now() < deadline
          ? inlineDiff(a, b)
          : undefined;
      remainingMarks -= marks?.length ?? 0;
      rows.push({
        before: a === undefined ? undefined : { number: left++, text: a },
        after: b === undefined ? undefined : { number: right++, text: b },
        marks,
      });
    }
  }
  return { rows, added, removed };
}
