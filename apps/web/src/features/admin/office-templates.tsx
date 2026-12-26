import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CheckCircle2,
  CloudUpload,
  Maximize2,
  Minimize2,
  TriangleAlert,
} from "lucide-react";
import {
  chartWarning,
  outlineWarning,
  DuplicateTemplate,
  publishOffice,
  type OfficeReview,
} from "@core/workflows/office-publication.js";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import "./office-templates.css";

const Surface = lazy(() =>
  import("@web/features/documents/template-surfaces.js").then((m) => ({
    default: m.TemplateSurface,
  })),
);
const library = "/plugins/doca.resources.manage/";
const defaults = "/admin/document-defaults";
const formatKeys = {
  rich_text: "shell.type.rich",
  presentation: "shell.type.slides",
  spreadsheet: "shell.type.sheet",
} as const;
type Settings = {
  revision: number;
  titles: Partial<Record<OfficeReview["format"], string | null>>;
};
type Status =
  | "uploading"
  | "publishing"
  | "published"
  | "defaulted"
  | "defaultFailed"
  | "uncertain";
type Review = {
  item: OfficeReview;
  settings?: Settings;
  libraryReady: boolean;
};
type ReviewError =
  "invalid" | "size" | "media" | "external" | "busy" | "failed";

async function inspect(
  file: File,
  signal: AbortSignal,
): Promise<Review | ReviewError> {
  if (!/\.(pptx|docx|xlsx)$/i.test(file.name) || !file.size) return "invalid";
  if (file.size > 30 * 1024 * 1024) return "size";
  const result = await fetch("/api/v1/admin/office-templates/review", {
    method: "POST",
    headers: {
      "Content-Type": "application/zip",
      "X-Doca-Filename": encodeURIComponent(file.name),
    },
    body: file,
    signal,
  });
  if (!result.ok) {
    if (result.status === 413) return "size";
    if (result.status === 429) return "busy";
    if (result.status === 400) return "invalid";
    if (result.status !== 422) return "failed";
    const { reason } = await result.json();
    return reason === "external" || reason === "media" || reason === "size"
      ? reason
      : "invalid";
  }
  const item: OfficeReview = await result.json();
  const [settings, capabilities] = await Promise.all([
    api<Settings>(defaults, "GET", undefined, signal).catch(() => undefined),
    api<{ admin: boolean }>(
      library + "capabilities",
      "GET",
      undefined,
      signal,
    ).catch(() => undefined),
  ]);
  return {
    item,
    libraryReady: capabilities?.admin === true,
    settings:
      settings && Number.isSafeInteger(settings.revision) && settings.titles
        ? settings
        : undefined,
  };
}

class PreviewBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
  onError: () => void;
}> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function NativePreview({ item }: { item: OfficeReview }) {
  const { t } = useI18n();
  const [model, setModel] = useState<{
    content: unknown;
    resolve: (id: string) => string;
  }>();
  useEffect(() => {
    // Generate temporary IDs for the read-only editor. Never mutate the reviewed
    // payload or look up a document attachment while previewing a local file.
    const urls = new Map<string, string>(),
      ids = new Map<string, string>();
    for (const image of item.assets) {
      const id = crypto.randomUUID();
      ids.set("material:" + image.key, id);
      const data = Uint8Array.from(atob(image.bytes), (ch) => ch.charCodeAt(0));
      urls.set(id, URL.createObjectURL(new Blob([data], { type: image.mime })));
    }
    const content = JSON.parse(JSON.stringify(item.content), (key, value) =>
      key === "assetId" || key === "path" ? (ids.get(value) ?? value) : value,
    );
    setModel({ content, resolve: (id) => urls.get(id) ?? "" });
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [item]);
  if (!model) return <p>{t("common.loading")}</p>;
  return (
    <Surface
      format={item.format}
      content={model.content}
      readOnly
      resolveAssetUrl={model.resolve}
    />
  );
}

export function OfficeTemplates() {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const [review, setReview] = useState<Review>();
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState<
    ReviewError | "duplicate" | "previewError"
  >();
  const [selected, setSelected] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const item = review?.item;
  const current = item && review.settings?.titles[item.format];
  const publishing = status === "publishing";
  const done =
    status === "published" ||
    status === "defaulted" ||
    status === "defaultFailed";
  useEffect(() => () => active.current?.abort(), []);
  function reset() {
    active.current?.abort();
    setStatus(undefined);
    setError(undefined);
    setReview(undefined);
    setSelected(false);
    setExpanded(false);
  }
  async function choose(file: File) {
    if (lock.current) return;
    reset();
    const controller = new AbortController();
    active.current = controller;
    setStatus("uploading");
    try {
      const result = await inspect(file, controller.signal);
      if (controller.signal.aborted) return;
      if (typeof result === "string") setError(result);
      else setReview(result);
    } catch {
      if (!controller.signal.aborted) setError("failed");
    } finally {
      if (!controller.signal.aborted) setStatus(undefined);
    }
  }
  async function publish() {
    if (!review || status || lock.current || !review.libraryReady || error)
      return;
    lock.current = true;
    setStatus("publishing");
    const { item, settings } = review;
    try {
      const [ref] = await publishOffice<string>(
        [item],
        (path, data) => api(library + path, data ? "POST" : "GET", data),
        () => {},
        (bytes) => bytes,
      );
      if (selected && settings) {
        try {
          await api(defaults, "PUT", {
            revision: settings.revision,
            format: item.format,
            ref,
          });
          setStatus("defaulted");
        } catch {
          setStatus("defaultFailed");
        }
      } else setStatus("published");
    } catch (e) {
      if (e instanceof DuplicateTemplate) {
        setError("duplicate");
        setStatus(undefined);
      } else setStatus("uncertain");
    } finally {
      lock.current = false;
    }
  }
  return (
    <section className="admin-card office-import">
      <div className="office-heading">
        <div>
          <h3>{t("office.heading")}</h3>
          <p className="subtle">{t("office.intro")}</p>
        </div>
        {item && !publishing && (
          <button onClick={reset}>
            {t(
              done || status === "uncertain"
                ? "office.another"
                : "common.cancel",
            )}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="office-warning">
          {t(`office.${error}` as const)}
        </p>
      )}
      {!item && (
        <div
          className="office-drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const files = e.dataTransfer.files;
            if (status !== "uploading" && files.length === 1)
              void choose(files[0]!);
          }}
        >
          <CloudUpload size={36} aria-hidden />
          {status === "uploading" ? (
            <>
              <strong role="status">{t("office.checking")}</strong>
              <button onClick={reset}>{t("common.cancel")}</button>
            </>
          ) : (
            <>
              <strong>{t("office.drop")}</strong>
              <span className="subtle">
                .pptx · .docx · .xlsx &nbsp; / &nbsp; ≤ 30 MiB
              </span>
              <input
                ref={input}
                type="file"
                hidden
                accept=".docx,.pptx,.xlsx"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) void choose(file);
                }}
              />
              <button
                className="primary"
                onClick={() => input.current?.click()}
              >
                {t("office.choose")}
              </button>
            </>
          )}
        </div>
      )}
      {item && done && (
        <div className="office-success" role="status">
          <img src={item.preview} alt="" />
          <div>
            <h3>
              <CheckCircle2 size={19} />
              {item.title}
            </h3>
            <p>
              {t(
                status === "defaulted"
                  ? "office.defaulted"
                  : "office.published",
              )}
            </p>
            {status === "defaultFailed" && (
              <p className="office-warning" role="alert">
                {t("office.defaultFailed")}
              </p>
            )}
            {review.settings && (
              <a href="#/admin?tab=platform">{t("admin.siteInfo")}</a>
            )}
          </div>
        </div>
      )}
      {item && !done && (
        <div className={"office-review" + (expanded ? " is-expanded" : "")}>
          <div className="office-document">
            <div className="office-preview-bar">
              <strong>{item.title}</strong>
              <button
                aria-label={t("resources.preview")}
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
              </button>
            </div>
            <div className="office-surface">
              <PreviewBoundary
                onError={() => setError("previewError")}
                fallback={<img src={item.preview} alt="" />}
              >
                <Suspense fallback={<p>{t("common.loading")}</p>}>
                  <NativePreview item={item} />
                </Suspense>
              </PreviewBoundary>
            </div>
          </div>
          <div className="office-checks">
            <h4>
              {item.warnings.length ? (
                <TriangleAlert size={18} />
              ) : (
                <CheckCircle2 size={18} />
              )}
              {t("office.checks")}
            </h4>
            <div className="subtle">
              {t(formatKeys[item.format])} · {t("office.images")}{" "}
              {item.assets.length}
            </div>
            {item.warnings.length ? (
              <ul>
                {item.warnings.map((w, i) => (
                  <li key={i}>
                    {w === chartWarning
                      ? t("office.chartWarning")
                      : w === outlineWarning
                        ? t("office.outlineWarning")
                        : w}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("office.noWarnings")}</p>
            )}
            {!review.libraryReady ? (
              <p className="office-warning" role="alert">
                {t("office.plugin")}
              </p>
            ) : (
              <>
                <p className="subtle">{t("office.scope")}</p>
                {review.settings ? (
                  <label className="office-default">
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={!!status}
                      onChange={(e) => setSelected(e.target.checked)}
                    />
                    <span>
                      {t("office.default")}
                      {current !== undefined && (
                        <small>
                          {t("office.replaces")}{" "}
                          {current ?? t("office.unavailable")}
                        </small>
                      )}
                    </span>
                  </label>
                ) : (
                  <p className="subtle">{t("office.noDefaults")}</p>
                )}
                {status === "uncertain" ? (
                  <p role="alert" className="office-warning">
                    {t("office.uncertain")}
                  </p>
                ) : (
                  <button
                    className="primary"
                    disabled={publishing || !!error}
                    onClick={() => void publish()}
                  >
                    {t(
                      publishing
                        ? "office.publishing"
                        : selected
                          ? "office.publishDefault"
                          : "office.publish",
                    )}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
