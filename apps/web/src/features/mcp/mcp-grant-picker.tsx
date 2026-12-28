import { ragToolIds, requiresExplicitMcpGrant } from "@core/shared/mcp-grants.js";
import {
  reviewReadIds,
  reviewWriteIds,
} from "@core/shared/mcp-review.js";
import { useI18n } from "@web/shared/i18n.js";
import { type McpGrants, reviewPresets, standardGrants } from "./mcp-grants.js";

export type McpCatalog = {
  tools: { id: string; description: string }[];
  skills: { id: string; name: string; description: string }[];
};

function GrantSummary({ grants }: { grants: McpGrants }) {
  const { t } = useI18n();
  return (
    <div>
      <strong>{t("mcp.tools")}</strong>
      <div>{grants.toolIds.join(", ") || "—"}</div>
      <strong>{t("mcp.skills")}</strong>
      <div>{grants.skillIds.join(", ") || "—"}</div>
    </div>
  );
}

export function McpGrantPicker({
  catalog,
  previous,
  value,
  onChange,
  disabled,
}: {
  catalog: McpCatalog;
  previous?: McpGrants & {
    kind: "personal" | "admin";
    grant_mode: "all" | "selected";
  };
  value: McpGrants;
  onChange: (next: McpGrants) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const available = new Set(catalog.tools.map(({ id }) => id));
  const standard = standardGrants(catalog);
  const adminSnapshot =
    previous?.kind === "admin" && previous.grant_mode === "all";
  function matches(tools: readonly string[], skills: readonly string[] = []) {
    return (
      tools.length === value.toolIds.length &&
      skills.length === value.skillIds.length &&
      tools.every((id) => value.toolIds.includes(id)) &&
      skills.every((id) => value.skillIds.includes(id))
    );
  }
  function grant(
    key: keyof McpGrants,
    id: string,
    title: string,
    description: string,
  ) {
    const selected = value[key].includes(id);
    return (
      <label className="mcp-grant" key={id}>
        <input
          type="checkbox"
          disabled={disabled}
          value={id}
          checked={selected}
          onChange={() =>
            onChange({
              toolIds: value.toolIds,
              skillIds: value.skillIds,
              [key]: selected
                ? value[key].filter((item) => item !== id)
                : [...value[key], id],
            })
          }
        />
        <span>
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
      </label>
    );
  }

  return (
    <>
      <section className="mcp-presets">
        {adminSnapshot && <p>{t("mcp.review.adminHelp")}</p>}
        <div className="mcp-actions">
          {(["read", "participate"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={matches(reviewPresets[key])}
              disabled={
                disabled || !reviewPresets[key].every((id) => available.has(id))
              }
              onClick={() =>
                onChange({ toolIds: [...reviewPresets[key]], skillIds: [] })
              }
            >
              {t(`mcp.review.${key}`)}
            </button>
          ))}
          {previous?.grant_mode === "all" && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={matches(standard.toolIds, standard.skillIds)}
              onClick={() => onChange(standard)}
            >
              {t(
                adminSnapshot
                  ? "mcp.review.adminStandard"
                  : "mcp.review.standard",
              )}
            </button>
          )}
        </div>
        <p>{t("mcp.review.presets")}</p>
        <details>
          <summary>
            {t("mcp.review.preview")} ·{" "}
            {t("mcp.scopeCount", {
              tools: value.toolIds.length,
              skills: value.skillIds.length,
            })}
          </summary>
          {previous && (
            <>
              <h4>
                {t(
                  adminSnapshot
                    ? "mcp.review.adminBefore"
                    : "mcp.review.before",
                )}
              </h4>
              <GrantSummary
                grants={previous.grant_mode === "all" ? standard : previous}
              />
            </>
          )}
          <h4>{t("mcp.review.after")}</h4>
          <GrantSummary grants={value} />
        </details>
      </section>
      <div className="mcp-grants mcp-review">
        {[reviewReadIds, reviewWriteIds].map((ids) => (
          <fieldset key={ids[0]}>
            <legend>
              {t(
                ids === reviewReadIds
                  ? "mcp.review.reads"
                  : "mcp.review.writes",
              )}
            </legend>
            {ids
              .filter((id) => available.has(id))
              .map((id) => grant("toolIds", id, t(`mcp.review.${id}`), id))}
          </fieldset>
        ))}
        {ragToolIds.some((id) => available.has(id)) && (
          <fieldset className="mcp-rag-grants">
            <legend>{t("mcp.rag.title")}</legend>
            <div className="mcp-grants">
              {ragToolIds
                .filter((id) => available.has(id))
                .map((id) => grant("toolIds", id, t(`mcp.rag.${id}`), id))}
            </div>
          </fieldset>
        )}
      </div>
      <div className="mcp-grants">
        <fieldset>
          <legend>{t("mcp.tools")}</legend>
          <div>
            {catalog.tools
              .filter(({ id }) => !requiresExplicitMcpGrant(id))
              .map((item) =>
                grant("toolIds", item.id, item.id, item.description),
              )}
          </div>
        </fieldset>
        <fieldset>
          <legend>{t("mcp.skills")}</legend>
          <div>
            {catalog.skills.map((item) =>
              grant("skillIds", item.id, item.name, item.description),
            )}
          </div>
        </fieldset>
      </div>
    </>
  );
}
