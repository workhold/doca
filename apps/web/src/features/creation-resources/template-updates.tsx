import { locales, localeNames, type Locale } from "@doca/i18n";
import { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, Upload } from "lucide-react";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { notifyFeedback } from "@web/shared/components/feedback.js";

type Entry = { id: string; title: string; edition: number; format: string };
type Status = {
  tag?: string;
  languages: Locale[];
  installed: boolean;
  failed: boolean;
  checkedAt?: string;
  available: Entry[];
  unlinked: Entry[];
};
type Conflict = { id: string; title: string; token: string };
type Result =
  | { added: number; updated: number; skipped: number }
  | { conflicts: Conflict[] };
const call = <T,>(op: string, body: unknown, signal?: AbortSignal) =>
  api<T>("/template-library/" + op, "POST", body, signal);
const status = (locale: Locale, force: boolean, signal?: AbortSignal) =>
  call<Status>("official/status", { locale, force }, signal);

export function TemplateUpdates({
  version,
  language,
  choose,
  done,
}: {
  version: number;
  language: Locale;
  choose: (locale: Locale) => void;
  done: () => void;
}) {
  const { t, locale } = useI18n();
  const [info, setInfo] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const [confirm, setConfirm] = useState<{
    items: Conflict[];
    pack?: unknown;
  }>();
  const upload = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (busy) return;
    const ac = new AbortController();
    const load = () =>
      status(language, false, ac.signal)
        .then((result) => {
          if (!ac.signal.aborted) {
            setInfo(result);
            setFailure(false);
          }
        })
        .catch(() => {
          if (!ac.signal.aborted) setFailure(true);
        });
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => {
      ac.abort();
      clearInterval(timer);
    };
  }, [version, busy, language]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      notifyFeedback(
        t(
          message === "template_language_mismatch"
            ? "templates.languageMismatch"
            : message === "template_changed"
              ? "templates.changed"
              : message === "template_download_failed"
                ? "templates.offline"
                : "templates.invalidPack",
        ),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  async function install(pack?: unknown, approved?: string[]) {
    setConfirm(undefined);
    const result =
      pack === undefined
        ? await call<Result>("official/download", {
            approved,
            locale: language,
          })
        : approved
          ? await call<Result>("import/confirm?locale=" + language, {
              pack,
              approved,
            })
          : await call<Result>("import?locale=" + language, pack);
    if ("conflicts" in result) {
      setConfirm({ items: result.conflicts, pack });
      return;
    }
    notifyFeedback(
      t("templates.result", {
        added: result.added,
        updated: result.updated,
        skipped: result.skipped,
      }),
      "success",
    );
    done();
  }
  const failed = failure || info?.failed;
  return (
    <>
      <section className="tl-updates" aria-busy={busy}>
        <div className="tl-update-status" aria-live="polite">
          <div>
            <strong>{t("templates.official")}</strong>
            {info?.tag && (
              <a
                href={
                  "https://github.com/workhold/doca-templates/releases/tag/" +
                  info.tag
                }
                target="_blank"
                rel="noreferrer"
              >
                {info.tag}
              </a>
            )}
          </div>
          <small>
            {busy
              ? t("common.loading")
              : failed
                ? t("templates.offline")
                : !info
                  ? t("resources.loading")
                  : !info.installed
                    ? t("templates.installHint")
                    : info.available.length
                      ? t("templates.available", {
                          count: info.available.length,
                        })
                      : t("templates.current")}
          </small>
          {info?.checkedAt && !busy && (
            <small>{new Date(info.checkedAt).toLocaleString(locale)}</small>
          )}
        </div>
        <div className="tl-update-actions">
          <label className="tl-language">
            {t("templates.language")}
            <select
              value={language}
              disabled={busy || !!confirm}
              onChange={(e) => choose(e.target.value as Locale)}
            >
              {locales.map((code) => (
                <option key={code} value={code}>
                  {localeNames[code]}
                  {info?.languages.includes(code) ? " ✓" : ""}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setInfo(await status(language, true));
              })
            }
          >
            <RefreshCw size={15} />
            {t("templates.check")}
          </button>
          {(!info?.installed || info.available.length > 0 || failed) && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => void run(() => install())}
            >
              <Download size={15} />
              {t(info?.installed ? "templates.update" : "templates.download")}
            </button>
          )}
          <input
            type="file"
            hidden
            ref={upload}
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file)
                void run(async () => {
                  if (file.size > 8 * 1024 * 1024) throw Error();
                  const pack = JSON.parse(await file.text());
                  if (pack?.version !== 2) throw Error();
                  await install(pack);
                });
            }}
          />
          <button disabled={busy} onClick={() => upload.current?.click()}>
            <Upload size={15} />
            {t("templates.import")}
          </button>
        </div>
        {info && info.languages.length > 0 && (
          <div className="tl-installed">
            {t("templates.installed")}
            {info.languages.map((code) => (
              <button
                key={code}
                disabled={busy || !!confirm}
                aria-pressed={language === code}
                onClick={() => choose(code)}
              >
                {localeNames[code]}
              </button>
            ))}
          </div>
        )}
      </section>
      {confirm && (
        <Dialog
          title={t("templates.update")}
          close={() => setConfirm(undefined)}
          className="modal-compact"
        >
          <p>{t("templates.overwrite")}</p>
          <ul>
            {confirm.items.map((item) => (
              <li key={item.id}>
                {item.title}
                <br />
                <small>{item.id}</small>
              </li>
            ))}
          </ul>
          <footer>
            <button onClick={() => setConfirm(undefined)}>
              {t("common.cancel")}
            </button>
            <button
              className="primary"
              onClick={() =>
                void run(() =>
                  install(
                    confirm.pack,
                    confirm.items.map((i) => i.token),
                  ),
                )
              }
            >
              {t("common.confirm")}
            </button>
          </footer>
        </Dialog>
      )}
    </>
  );
}

export function LinkTemplate({
  language,
  format,
  link,
  busy,
}: {
  language: Locale;
  format: string;
  link: (id: string, locale: Locale) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(language);
  const [active, setActive] = useState(false);
  const [choices, setChoices] = useState<Entry[]>([]);
  const [id, setId] = useState("");
  useEffect(() => {
    if (!active) return;
    const ac = new AbortController();
    void status(selected, true, ac.signal)
      .then((info) => {
        if (!ac.signal.aborted)
          setChoices(info.unlinked.filter((item) => item.format === format));
      })
      .catch(() => {
        // Offline admins can still enter the UUID from the downloaded pack.
      });
    return () => ac.abort();
  }, [active, selected, format]);

  if (!active)
    return (
      <button disabled={busy} onClick={() => setActive(true)}>
        {t("templates.link")}
      </button>
    );
  return (
    <>
      <label>
        {t("templates.language")}
        <select
          value={selected}
          disabled={busy}
          onChange={(e) => {
            setId("");
            setChoices([]);
            setSelected(e.target.value as Locale);
          }}
        >
          {locales.map((code) => (
            <option key={code} value={code}>
              {localeNames[code]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("templates.linkHint")}
        {choices.length > 0 && (
          <select value={id} onChange={(e) => setId(e.target.value)}>
            <option value="">UUID</option>
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title} · {item.id}
              </option>
            ))}
          </select>
        )}
        <input
          placeholder="UUID"
          value={id}
          onChange={(e) => setId(e.target.value.trim())}
        />
      </label>
      <button
        disabled={
          busy ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
            id,
          )
        }
        onClick={() => link(id, selected)}
      >
        {t("common.confirm")}
      </button>
    </>
  );
}
