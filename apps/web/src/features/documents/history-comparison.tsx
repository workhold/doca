import { useEffect, useMemo, useState } from "react";
import { htmlLang } from "@doca/i18n";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { Dialog } from "./dialogs.js";
import { historyDiff, type DiffRow } from "./history-diff.js";
import {
  HistorySnapshotPreview,
  type HistorySnapshot,
} from "./history-snapshot.js";
import { SurfaceComparison } from "./history-surface-comparison.js";
import "./history-comparison.css";

export type HistoryEntry = { id: string; display_name: string };

export function HistoryComparison({
  id,
  older,
  newer,
  close,
}: {
  id: string;
  older: HistoryEntry;
  newer: HistoryEntry | undefined;
  close: () => void;
}) {
  const { t } = useI18n();
  const [pair, setPair] = useState<[HistorySnapshot, HistorySnapshot]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const read = (version: string) =>
      api<HistorySnapshot>(
        `/resources/${id}/versions/${version}`,
        "GET",
        undefined,
        controller.signal,
      );
    Promise.all([read(older.id), read(newer?.id ?? "current")])
      .then((result) => {
        if (!controller.signal.aborted) setPair(result);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        controller.abort();
        setError(e.message);
      });
    return () => controller.abort();
  }, [id, older.id, newer?.id, attempt]);

  return (
    <Dialog
      title={t("record.compare")}
      close={close}
      className="history-comparison"
    >
      {pair ? (
        <ComparisonBody
          id={id}
          pair={pair}
          authors={[older.display_name, newer?.display_name]}
        />
      ) : error ? (
        <div role="alert">
          <p>{error}</p>
          <button
            onClick={() => {
              setError("");
              setAttempt(attempt + 1);
            }}
          >
            {t("shell.retry")}
          </button>
        </div>
      ) : (
        <p role="status">{t("common.loading")}</p>
      )}
    </Dialog>
  );
}

function ComparisonBody({
  id,
  pair,
  authors,
}: {
  id: string;
  pair: [HistorySnapshot, HistorySnapshot];
  authors: [string, string | undefined];
}) {
  const { t, locale } = useI18n();
  const [originals, setOriginals] = useState(false);
  const [before, after] = pair;
  const visual = !!(before.surface || after.surface);
  const diff = useMemo(
    () => (visual ? null : historyDiff(before.text, after.text)),
    [visual, before.text, after.text],
  );
  const renamed = before.title !== after.title;
  return (
    <>
      {!visual && (
        <div className="comparison-toolbar">
          {diff ? (
            <>
              <div className="comparison-modes">
                <button
                  aria-pressed={!originals}
                  onClick={() => setOriginals(false)}
                >
                  {t("record.textDiff")}
                </button>
                <button
                  aria-pressed={originals}
                  onClick={() => setOriginals(true)}
                >
                  {t("record.originals")}
                </button>
              </div>
              {!originals && (
                <span className="subtle">
                  {before.markdown !== undefined
                    ? t("record.markdownDiff")
                    : t("record.richDiff")}
                </span>
              )}
            </>
          ) : (
            <span className="subtle">{t("record.diffLimit")}</span>
          )}
        </div>
      )}
      <div className="comparison-headings">
        {pair.map((snapshot, index) => (
          <div key={snapshot.id}>
            <div className="comparison-label">
              <strong>
                {index === 0
                  ? t("record.older")
                  : snapshot.id === "current"
                    ? t("record.currentDocument")
                    : t("record.newer")}
              </strong>
              <time dateTime={snapshot.createdAt}>
                {new Date(snapshot.createdAt).toLocaleString(htmlLang(locale))}
              </time>
              {authors[index] && <span>{authors[index]}</span>}
              {diff && !originals && diff.rows.length > 0 && (
                <b className={index ? "added" : "removed"}>
                  {index
                    ? t("record.addedLines", { lines: diff.added })
                    : t("record.removedLines", { lines: diff.removed })}
                </b>
              )}
            </div>
            <div className="comparison-title" title={snapshot.title}>
              {renamed ? (
                index ? (
                  <ins>{snapshot.title}</ins>
                ) : (
                  <del>{snapshot.title}</del>
                )
              ) : (
                snapshot.title
              )}
            </div>
          </div>
        ))}
      </div>
      {before.surface && after.surface ? (
        <SurfaceComparison
          id={id}
          before={before.surface}
          after={after.surface}
        />
      ) : originals || !diff ? (
        <div className="comparison-originals">
          {pair.map((snapshot) => (
            <div key={snapshot.id} className="version-preview">
              <HistorySnapshotPreview id={id} snapshot={snapshot} />
            </div>
          ))}
        </div>
      ) : diff.rows.length === 0 ? (
        <p className="empty">{t("record.sameText")}</p>
      ) : (
        <div className="comparison-lines" tabIndex={0}>
          {diff.rows.map((row, index) =>
            "skipped" in row ? (
              <div key={index} className="comparison-gap">
                {t("record.skippedLines", { lines: row.skipped })}
              </div>
            ) : (
              <LinePair key={index} row={row} />
            ),
          )}
        </div>
      )}
    </>
  );
}

function LinePair({ row }: { row: Exclude<DiffRow, { skipped: number }> }) {
  const changed = row.before?.text !== row.after?.text;
  return (
    <div className={changed ? "comparison-row changed" : "comparison-row"}>
      {(["before", "after"] as const).map((side) => {
        const line = row[side];
        if (!line) return <div key={side} className="comparison-blank" />;
        const newer = side === "after";
        return (
          <div key={side} className="comparison-line">
            <span className="comparison-number">
              {line.number} {changed && (newer ? "+" : "−")}
            </span>
            <span>
              {row.marks?.map((mark, i) => {
                if (mark.added) return newer && <ins key={i}>{mark.value}</ins>;
                if (mark.removed)
                  return !newer && <del key={i}>{mark.value}</del>;
                return mark.value;
              }) ?? line.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}
