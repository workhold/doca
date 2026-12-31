import { useEffect, useId, useState } from "react";
import { Input, Switch } from "antd";
import { BookOpen, Plus, Sparkles } from "lucide-react";
import { useI18n } from "@web/shared/i18n.js";
import { api } from "@web/shared/api.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { SectionHeading } from "./hub-heading.js";
import { path, safeError } from "./hub-view.js";
import "./hub-skills.css";

const endpoint = path("/official-skills");
// Keep editor guides first. Only the built-in IDs are stable, names are editable.
const manuals = [
  "writing",
  "spreadsheet",
  "canvas",
  "presentation",
  "knowledge",
  "files",
];
const formats = [
  "rich_text",
  "markdown",
  "spreadsheet",
  "canvas",
  "presentation",
] as const;
const editable = ["name", "description", "content", "formats"] as const;
type Skill = {
  id: string;
  name: string;
  description: string;
  content: string;
  formats: (typeof formats)[number][];
  enabled: boolean;
  overrideFields?: (typeof editable)[number][];
};
type SkillList = { revision: number; skills: Skill[] };
function isBuiltin(skill: Skill) {
  return manuals.includes(skill.id);
}
function overrideChanges(source: Skill, edited: Skill): Skill {
  if (!isBuiltin(source)) return edited;
  const overrides = editable.filter((field) => {
    if (source.overrideFields?.includes(field)) return true;
    if (field !== "formats") return source[field].trim() !== edited[field];
    return formats.some(
      (value) =>
        source.formats.includes(value) !== edited.formats.includes(value),
    );
  });
  return overrides.length ? { ...edited, overrideFields: overrides } : edited;
}

function SkillEditor({
  original,
  creating,
  busy,
  error,
  save,
  close,
}: {
  original: Skill;
  creating: boolean;
  busy: boolean;
  error: string;
  save: (skill: Skill) => Promise<void>;
  close: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const [draft, setDraft] = useState(original);
  const [reset, setReset] = useState(false);
  const builtin = isBuiltin(original);
  const ready = !!(
    draft.name.trim() &&
    draft.description.trim() &&
    draft.content.trim()
  );
  const patch = (changes: Partial<Skill>) =>
    setDraft((previous) => ({ ...previous, ...changes }));
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (reset) return void save({ ...original, overrideFields: [] });
    if (!ready) return;
    void save(
      overrideChanges(original, {
        ...draft,
        name: draft.name.trim(),
        description: draft.description.trim(),
        content: draft.content.trim(),
      }),
    );
  }
  return (
    <Dialog
      title={t(
        builtin
          ? "aiHub.skills.adjust"
          : creating
            ? "aiHub.skills.add"
            : "aiHub.editSkill",
      )}
      className="ai-hub-dialog hub-skill-editor"
      close={() => !busy && close()}
    >
      <form id={formId} onSubmit={submit}>
        {reset ? (
          <>
            <strong>{original.name}</strong>
            <p>{t("aiHub.skills.confirmReset")}</p>
          </>
        ) : (
          <>
            <label>
              {t("aiHub.skillName")}
              <Input
                name="name"
                maxLength={80}
                required
                disabled={busy}
                value={draft.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <label>
              {t("aiHub.skillDescription")}
              <Input.TextArea
                name="description"
                required
                maxLength={500}
                rows={2}
                disabled={busy}
                value={draft.description}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </label>
            <fieldset disabled={busy}>
              <legend>{t("aiAdmin.skillFormats")}</legend>
              <div className="hub-skill-formats">
                {formats.map((fmt) => (
                  <label className="check" key={fmt}>
                    <input
                      type="checkbox"
                      value={fmt}
                      checked={draft.formats.includes(fmt)}
                      onChange={(e) =>
                        patch({
                          formats: e.target.checked
                            ? [...draft.formats, fmt]
                            : draft.formats.filter((f) => f !== fmt),
                        })
                      }
                    />
                    {t(
                      `aiAdmin.format.${fmt === "rich_text" ? "document" : fmt}`,
                    )}
                  </label>
                ))}
              </div>
            </fieldset>
            <label>
              {t("aiHub.skillContent")}
              <Input.TextArea
                name="content"
                maxLength={12000}
                rows={8}
                required
                disabled={busy}
                value={draft.content}
                onChange={(e) => patch({ content: e.target.value })}
              />
            </label>
            <div className="hub-skill-switch">
              <Switch
                disabled={busy}
                checked={draft.enabled}
                aria-label={t("aiAdmin.enableSkill")}
                onChange={(enabled) => patch({ enabled })}
              />
              {t("aiAdmin.enableSkill")}
            </div>
            <span className="subtle">
              {ready
                ? t("aiAdmin.skillPermission")
                : t("aiHub.skills.required")}
            </span>
          </>
        )}
        {error && (
          <div className="ai-hub-alert" role="alert">
            {error}
          </div>
        )}
      </form>
      <footer>
        {!reset && builtin && !!original.overrideFields?.length && (
          <button
            disabled={busy}
            className="hub-skill-reset"
            onClick={() => setReset(true)}
          >
            {t("aiHub.skills.reset")}
          </button>
        )}
        <button
          disabled={busy}
          onClick={() => (reset ? setReset(false) : close())}
        >
          {t("common.cancel")}
        </button>
        <button
          form={formId}
          type="submit"
          className="primary"
          disabled={busy || (!ready && !reset)}
        >
          {t(reset ? "aiHub.skills.reset" : "aiAdmin.save")}
        </button>
      </footer>
    </Dialog>
  );
}

export function HubSkills() {
  const { t } = useI18n();
  const [state, setState] = useState<SkillList>();
  const [editing, setEditing] = useState<Skill>();
  const [error, setError] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api<SkillList>(endpoint, "GET", undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setState(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setReadFailed(true);
      });
    return () => controller.abort();
  }, []);
  if (!state)
    return (
      <section className="ai-hub-card">
        {readFailed ? (
          <p className="ai-hub-alert" role="alert">
            {t("aiHub.requestFailed")}
          </p>
        ) : (
          t("common.loading")
        )}
      </section>
    );
  const { revision, skills } = state;
  const official = skills
    .filter(isBuiltin)
    .sort((a, b) => manuals.indexOf(a.id) - manuals.indexOf(b.id));
  const custom = skills.filter((skill) => !isBuiltin(skill));
  function edit(skill?: Skill) {
    setError("");
    setEditing(skill);
  }
  async function save(skill: Skill) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const items = skills.some((item) => item.id === skill.id)
        ? skills.map((item) => (item.id === skill.id ? skill : item))
        : [...skills, skill];
      const updated = await api<SkillList>(endpoint, "PUT", {
        revision,
        skills: items,
      });
      setState(updated);
      setEditing(undefined);
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  function row(skill: Skill) {
    const builtin = isBuiltin(skill);
    return (
      <article className="hub-skill-row" key={skill.id} data-skill={skill.id}>
        <div>
          <h4>
            {skill.name}
            {builtin && (
              <span className="hub-skill-badge">
                {t("aiHub.skills.builtin")}
              </span>
            )}
          </h4>
          <p className="subtle">{skill.description}</p>
          {skill.formats.length > 0 && (
            <div className="hub-skill-formats">
              {skill.formats.map((format) => (
                <span key={format}>
                  {t(
                    `aiAdmin.format.${format === "rich_text" ? "document" : format}`,
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="hub-skill-actions">
          <Switch
            disabled={busy}
            checked={skill.enabled}
            aria-label={skill.name}
            onChange={(enabled) => void save({ ...skill, enabled })}
          />
          <button disabled={busy} onClick={() => edit(skill)}>
            {t(builtin ? "aiHub.skills.adjust" : "aiHub.edit")}
          </button>
        </div>
      </article>
    );
  }
  const limit = skills.length >= 30;
  return (
    <div className="ai-hub-skills">
      {error && !editing && (
        <div role="alert" className="ai-hub-alert">
          {error}
        </div>
      )}
      <section className="ai-hub-card">
        <SectionHeading
          icon={BookOpen}
          title={t("aiHub.skillsTitle")}
          help={t("aiHub.skills.help")}
        />
        {official.length ? (
          official.map(row)
        ) : (
          <p className="subtle">{t("aiHub.noSkills")}</p>
        )}
      </section>
      <section className="ai-hub-card">
        <SectionHeading
          icon={Sparkles}
          title={t("aiHub.skills.custom")}
          help={t("aiHub.skills.customHelp")}
          action={
            <button
              className="primary"
              disabled={busy || limit}
              onClick={() =>
                edit({
                  id: `custom-${crypto.randomUUID()}`,
                  name: "",
                  description: "",
                  content: "",
                  formats: [],
                  enabled: true,
                })
              }
            >
              <Plus size={16} />
              {t("aiHub.skills.add")}
            </button>
          }
        />
        {limit && <p className="subtle">{t("aiHub.skills.limit")}</p>}
        {custom.length ? (
          custom.map(row)
        ) : (
          <p className="subtle hub-skill-empty">{t("aiHub.skills.empty")}</p>
        )}
      </section>
      {editing && (
        <SkillEditor
          original={editing}
          creating={!skills.some((s) => s.id === editing.id)}
          busy={busy}
          error={error}
          close={() => edit()}
          save={save}
        />
      )}
    </div>
  );
}
