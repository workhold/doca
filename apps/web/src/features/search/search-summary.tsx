import { encodeSystemError, systemErrorMessage } from "@doca/i18n";
import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, apiResponse } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

type Reference = {
  sourceKind: "document" | "file";
  sourceId: string;
  anchor: {
    heading: string;
    ordinal: number;
    content_hash: string;
    fingerprint: string;
  };
};
type Citation = Reference & { index: number; title: string };
type Request = {
  query: string;
  mode: "keyword" | "ai" | "auto";
  documentIds: string[];
  fileIds: string[];
};
type Stage = "retrieving" | "generating";
type Answer = { text: string; citations: Citation[] };

class SummaryFailure extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function verifyAnswer({ text, citations }: Answer, request: Request) {
  const cited = new Set(
    Array.from(text.matchAll(/\[(\d+)\]/g), (match) => Number(match[1])),
  );
  if (
    !Array.isArray(citations) ||
    Boolean(text.trim()) !== Boolean(citations.length)
  )
    throw Error();
  for (const { index, sourceKind, sourceId, title, anchor } of citations) {
    const ids =
      sourceKind === "document"
        ? request.documentIds
        : sourceKind === "file"
          ? request.fileIds
          : [];
    if (
      !ids.includes(sourceId) ||
      !Number.isSafeInteger(index) ||
      index < 1 ||
      !cited.delete(index) ||
      typeof title !== "string" ||
      typeof anchor.heading !== "string" ||
      !Number.isSafeInteger(anchor.ordinal) ||
      typeof anchor.content_hash !== "string" ||
      typeof anchor.fingerprint !== "string"
    )
      throw Error();
  }
  if (cited.size) throw Error();
}

// JSON lines can span arbitrary network and UTF-8 boundaries. A disconnected
// stream without the final, scoped citations is never a complete answer.
async function readAnswer(
  response: Response,
  request: Request,
  signal: AbortSignal,
  onProgress: (stage: Stage, text: string) => void,
) {
  if (!response.body) throw Error();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "",
    text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) throw Error();
      buffer += chunk.value;
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const event = JSON.parse(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (
          event.type === "progress" &&
          (event.stage === "retrieving" || event.stage === "generating")
        )
          onProgress(event.stage, text);
        else if (event.type === "delta" && typeof event.text === "string") {
          text += event.text;
          onProgress("generating", text);
        } else if (event.type === "done") {
          const answer = { text, citations: event.citations };
          verifyAnswer(answer, request);
          return answer;
        } else if (
          event.type === "error" &&
          typeof event.code === "string" &&
          event.code.startsWith("rag_")
        ) {
          throw new SummaryFailure(event.code);
        } else throw Error();
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function SearchSummary({
  query,
  mode,
  documentIds,
  fileIds,
  open,
}: Request & { open: (reference: Reference & { title: string }) => void }) {
  const { t } = useI18n();
  const [stage, setStage] = useState<Stage | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [resolving, setResolving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function stop() {
    pending.current?.abort();
    pending.current = null;
    setStage(null);
    setAnswer(null);
  }
  async function summarize() {
    if (pending.current) return;
    const request = {
      query,
      mode,
      documentIds: documentIds.slice(0, 100),
      fileIds: fileIds.slice(0, 100),
    };
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setError("");
    setStage("retrieving");
    setAnswer(null);
    try {
      const response = await apiResponse("/rag/query", "POST", request, signal);
      signal.throwIfAborted();
      const value = await readAnswer(
        response,
        request,
        signal,
        (step, text) => {
          setStage(step);
          if (text) setAnswer({ text, citations: [] });
        },
      );
      if (!signal.aborted) setAnswer(value);
    } catch (reason) {
      if (signal.aborted) return;
      setAnswer(null);
      setError(
        reason instanceof SummaryFailure
          ? systemErrorMessage(encodeSystemError({ code: reason.code }), t)
          : reason instanceof Error && "status" in reason
            ? reason.message
            : t("rag.error.queryFailed"),
      );
    } finally {
      if (!signal.aborted) {
        pending.current = null;
        setStage(null);
      }
    }
  }
  async function resolve({ sourceKind, sourceId, anchor }: Citation) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setResolving(true);
    setError("");
    try {
      const current = await api<Reference & { title: string }>(
        "/rag/query/resolve",
        "POST",
        { sourceKind, sourceId, anchor },
        controller.signal,
      );
      if (current.sourceKind !== sourceKind || current.sourceId !== sourceId)
        throw Error();
      if (!controller.signal.aborted) open(current);
    } catch {
      if (!controller.signal.aborted) setError(t("rag.error.stale"));
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setResolving(false);
      }
    }
  }
  return (
    <section className="search-summary" aria-label={t("search.summarize")}>
      <div className="search-summary-actions">
        <button
          type="button"
          disabled={resolving}
          onClick={stage ? stop : () => void summarize()}
        >
          <Sparkles size={14} />
          {stage ? t("common.cancel") : t("search.summarize")}
        </button>
        {stage ? (
          <span role="status">
            {stage === "retrieving"
              ? t("search.retrieving")
              : t("search.generating")}
          </span>
        ) : (
          <span>
            {t("search.summaryHelp")}
            {(documentIds.length > 100 || fileIds.length > 100) && (
              <> {t("search.summaryLimit")}</>
            )}
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="search-inline-error">
          {error}
        </p>
      )}
      {answer && (
        <>
          <p className="search-summary-text">
            {answer.text || t("search.summaryEmpty")}
          </p>
          {!!answer.citations.length && (
            <div className="search-summary-sources" aria-busy={resolving}>
              <span>{t("search.summarySources")}</span>
              {answer.citations.map((citation) => (
                <button
                  key={citation.index}
                  type="button"
                  disabled={resolving}
                  onClick={() => void resolve(citation)}
                >
                  [{citation.index}] {citation.title}
                  {citation.anchor.heading &&
                    citation.anchor.heading !== citation.title && (
                      <> · {citation.anchor.heading}</>
                    )}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
