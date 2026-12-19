import { Select } from "antd";
import { useEffect, useState } from "react";
import { composingKey } from "@web/features/search/composition.js";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

export type Collaborator = {
  id: string;
  display_name: string;
  public_id?: string;
};

export function CollaboratorPicker({
  selected,
  submitted,
  disabled,
  change,
}: {
  selected: Collaborator[];
  submitted: ReadonlySet<string>;
  disabled: boolean;
  change: (users: Collaborator[]) => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [lookup, setLookup] = useState<{
    query: string;
    users: Collaborator[];
    error?: string;
  }>();
  const query = search.trim();
  const result = lookup?.query === query ? lookup : undefined;
  useEffect(() => {
    if (query.length < 2) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      void api<{ items: Collaborator[] }>(
        `/users/lookup?q=${encodeURIComponent(query)}`,
        "GET",
        undefined,
        request.signal,
      )
        .then(({ items }) => {
          if (!request.signal.aborted) setLookup({ query, users: items });
        })
        .catch((error: Error) => {
          if (!request.signal.aborted)
            setLookup({ query, users: [], error: error.message });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [query]);

  const available =
    result?.users.filter((user) => !submitted.has(user.id)) ?? [];
  const users = new Map(
    [...available, ...selected].map((user) => [user.id, user]),
  );
  const loading = query.length >= 2 && !result;

  return (
    <Select
      className="permissions-user-select"
      mode="multiple"
      aria-label={t("dialog.chooseCollaborator")}
      placeholder={t("personPicker.placeholder")}
      autoFocus
      disabled={disabled}
      open={open && query.length >= 2 && !disabled}
      onOpenChange={setOpen}
      maxCount={50}
      virtual={false}
      labelInValue
      value={selected.map((user) => ({
        value: user.id,
        label: user.display_name,
      }))}
      showSearch={{
        // Keep partial input while the results popup waits for two characters.
        autoClearSearchValue: false,
        filterOption: false,
        searchValue: search,
        onSearch: (value) => {
          setSearch(value);
          setOpen(value.trim().length >= 2);
        },
      }}
      options={available.map((user) => ({
        value: user.id,
        label: user.display_name,
        account: user.public_id ?? user.id,
      }))}
      optionRender={({ data }) => (
        <span className="permissions-user-option">
          <span>{data.label}</span>
          <small>@{data.account}</small>
        </span>
      )}
      popupRender={(menu) => <div data-permissions-popup>{menu}</div>}
      loading={loading}
      notFoundContent={
        loading
          ? t("common.loading")
          : result?.error ||
            t(
              query.length < 2
                ? "personPicker.placeholder"
                : "personPicker.empty",
            )
      }
      onInputKeyDown={(event) => {
        if (composingKey(event.nativeEvent)) event.stopPropagation();
        else if (event.key === "Enter") event.preventDefault();
      }}
      onChange={(values: { value: string }[]) => {
        change(values.flatMap(({ value }) => users.get(value) ?? []));
        setSearch("");
        setOpen(false);
      }}
    />
  );
}
