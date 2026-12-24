import { useState } from "react";
import { ArrowDown, ArrowUp, Search, CalendarDays } from "lucide-react";
import { Select } from "@web/shared/components/select.js";
import { useI18n } from "@web/shared/i18n.js";

export const initialFilters = {
  q: "",
  status: "active",
  author: "",
  format: "",
  createdFrom: "",
  createdBefore: "",
  updatedFrom: "",
  updatedBefore: "",
  sort: "title",
  order: "asc",
};
type Filters = typeof initialFilters;

// Both dates are inclusive in the UI. Advance the local calendar day even across DST.
export function appendFilters(params: URLSearchParams, filters: Filters) {
  for (const [key, value] of Object.entries(filters)) {
    if (!value.trim()) continue;
    if (key.endsWith("From") || key.endsWith("Before")) {
      const date = new Date(value + "T00:00:00");
      if (!Number.isFinite(date.getTime())) continue;
      if (key.endsWith("Before")) date.setDate(date.getDate() + 1);
      params.set(key, date.toISOString());
    } else params.set(key, value.trim());
  }
}

export function DocumentFilters({
  documents,
  books,
  filters,
  apply,
}: {
  documents: boolean;
  books: boolean;
  filters: Filters;
  apply: (filters: Filters) => void;
}) {
  const { t } = useI18n();
  const [dates, setDates] = useState(
    !!(
      filters.createdFrom ||
      filters.createdBefore ||
      filters.updatedFrom ||
      filters.updatedBefore
    ),
  );
  const [draft, setDraft] = useState(filters);
  const title = t(
    documents || books
      ? "admin.documentViewSearch"
      : "admin.documentViewLibrarySearch",
  );
  const change = (patch: Partial<Filters>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    apply(next);
  };
  const hasDates =
    draft.createdFrom ||
    draft.createdBefore ||
    draft.updatedFrom ||
    draft.updatedBefore;
  return (
    <form
      className="admin-document-filters"
      onSubmit={(event) => {
        event.preventDefault();
        apply(draft);
      }}
    >
      <div className="admin-document-fields">
        {(["q", "author"] as const).map((key) => {
          const label = key === "q" ? title : t("admin.documentViewAuthor");
          return (
            <label key={key} className="search-field admin-document-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                maxLength={160}
                aria-label={label}
                placeholder={label}
                value={draft[key]}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft({ ...draft, [key]: value });
                  if (filters[key] && !value.trim())
                    apply({ ...filters, [key]: "" });
                }}
              />
            </label>
          );
        })}
        <Select
          value={draft.status}
          aria-label={t("ticket.col.status")}
          onChange={(e) => change({ status: e.target.value })}
        >
          <option value="all">{t("admin.documentViewStatus")}</option>
          <option value="active">{t("admin.documentViewActive")}</option>
          <option value="trash">{t("nav.trash")}</option>
          <option value="deleted">{t("admin.documentViewDeleted")}</option>
        </Select>
        {documents && (
          <Select
            value={draft.format}
            aria-label={t("doc.filterType")}
            onChange={(e) => change({ format: e.target.value })}
          >
            <option value="">{t("doc.filter.all")}</option>
            <option value="rich_text">{t("shell.type.rich")}</option>
            <option value="markdown">{t("shell.type.markdown")}</option>
            <option value="spreadsheet">{t("shell.type.sheet")}</option>
            <option value="canvas">{t("shell.type.canvas")}</option>
            <option value="presentation">{t("shell.type.slides")}</option>
          </Select>
        )}
        <button type="submit" className="primary">
          {t("common.search")}
        </button>
        <button
          type="button"
          className="quiet-button"
          onClick={() => {
            change(initialFilters);
            setDates(false);
          }}
        >
          {t("search.reset")}
        </button>
      </div>
      <div className="admin-document-fields">
        <button
          type="button"
          aria-expanded={dates}
          className="quiet-button"
          onClick={() => setDates(!dates)}
        >
          <CalendarDays size={15} />
          {t("home.created")} / {t("shell.updated")}
          {hasDates && " •"}
        </button>
        <Select
          aria-label={t("home.sortField")}
          value={draft.sort}
          onChange={(e) =>
            change({
              sort: e.target.value,
              order: e.target.value === "title" ? "asc" : "desc",
            })
          }
        >
          <option value="title">{t("resources.sort.name")}</option>
          <option value="created_at">{t("home.created")}</option>
          <option value="updated_at">{t("shell.updated")}</option>
        </Select>
        {draft.sort !== "title" && (
          <button
            type="button"
            className="quiet-button"
            aria-label={t("home.sortOrder")}
            onClick={() =>
              change({ order: draft.order === "desc" ? "asc" : "desc" })
            }
          >
            {draft.order === "desc" ? (
              <ArrowDown size={15} />
            ) : (
              <ArrowUp size={15} />
            )}
            {t(
              draft.order === "desc"
                ? "settings.order.newest"
                : "settings.order.oldest",
            )}
          </button>
        )}
      </div>
      {dates && (
        <div className="admin-document-dates">
          {(["created", "updated"] as const).map((field) => {
            const start = `${field}From` as const;
            const end = `${field}Before` as const;
            return (
              <div key={field} className="admin-document-range">
                <span>
                  {t(field === "created" ? "home.created" : "shell.updated")}
                </span>
                <input
                  type="date"
                  aria-label={t(
                    field === "created"
                      ? "admin.documentViewCreatedFrom"
                      : "admin.documentViewUpdatedFrom",
                  )}
                  max={draft[end]}
                  value={draft[start]}
                  onChange={(e) => change({ [start]: e.target.value })}
                />
                <span aria-hidden="true">–</span>
                <input
                  type="date"
                  aria-label={t(
                    field === "created"
                      ? "admin.documentViewCreatedTo"
                      : "admin.documentViewUpdatedTo",
                  )}
                  min={draft[start]}
                  value={draft[end]}
                  onChange={(e) => change({ [end]: e.target.value })}
                />
              </div>
            );
          })}
        </div>
      )}
    </form>
  );
}
