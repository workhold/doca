import { useState } from "react";
import { X } from "lucide-react";
import { Feedback } from "@web/shared/components/feedback.js";
import { Select } from "@web/shared/components/select.js";
import { UserBadge } from "@web/shared/components/user-badge.js";
import { useI18n } from "@web/shared/i18n.js";
import { PersonPicker } from "./person-picker.js";

type Status = "granted" | "invited" | "existing" | "pending" | "unavailable";
export type BatchInvitationOutcome = {
  userId: string;
  status: Status;
  error?: string;
};
type Person = {
  id: string;
  display_name: string;
  role?: string;
  outcome?: BatchInvitationOutcome;
};
const statuses = {
  granted: "permissionsUi.batchGranted",
  invited: "permissionsUi.batchInvited",
  existing: "permissionsUi.batchExisting",
  pending: "permissionsUi.batchPending",
  unavailable: "permissionsUi.batchUnavailable",
} as const;

export function BatchCollaboratorInvite({
  roles,
  roleLabel,
  supportsDescendants,
  invite,
  refresh,
  cancel,
}: {
  roles: readonly string[];
  roleLabel: (role: string) => string;
  supportsDescendants?: boolean;
  invite: (input: {
    message: string;
    members: { userId: string; role: string; includeDescendants: boolean }[];
  }) => Promise<{ items: BatchInvitationOutcome[] }>;
  refresh: () => Promise<void>;
  cancel: () => void;
}) {
  const { t } = useI18n();
  const [people, setPeople] = useState<Person[]>([]);
  const [role, setRole] = useState("reader");
  const [includeDescendants, setIncludeDescendants] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editable = (person: Person) =>
    !person.outcome || person.outcome.status === "unavailable";
  const pending = people.filter(editable);

  async function submit() {
    if (!pending.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await invite({
        message: message.trim(),
        members: pending.map((person) => ({
          userId: person.id,
          role: person.role ?? role,
          includeDescendants: !!supportsDescendants && includeDescendants,
        })),
      });
      const outcomes = new Map(
        result.items.map((item) => [item.userId, item]),
      );
      setPeople((list) =>
        list.map((person) => {
          const outcome = outcomes.get(person.id);
          return outcome
            ? { ...person, role: person.role ?? role, outcome }
            : person;
        }),
      );
      await refresh();
    } catch (failure) {
      setError((failure as Error).message);
      if ((failure as { status?: number }).status === 409)
        await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="permissions-invite-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset className="permissions-form" disabled={busy}>
        <div className="permissions-invite-recipient">
          <h3>{t("dialog.chooseCollaborator")}</h3>
          {people.length < 50 ? (
            <PersonPicker
              autoFocus
              selectedIds={new Set(people.map((person) => person.id))}
              select={(user) =>
                setPeople((list) =>
                  list.some((person) => person.id === user.id)
                    ? list
                    : [...list, user],
                )
              }
            />
          ) : (
            <p className="subtle">{t("permissionsUi.batchLimit")}</p>
          )}
        </div>
        <label>
          {t("permissionsUi.batchDefaultRole")}
          <Select
            aria-label={t("permissionsUi.batchDefaultRole")}
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            {roles.map((option) => (
              <option key={option} value={option}>
                {roleLabel(option)}
              </option>
            ))}
          </Select>
        </label>
        {!!people.length && (
          <ul className="permissions-batch-people" aria-live="polite">
            {people.map((person) => (
              <li key={person.id}>
                <div>
                  <UserBadge
                    passive
                    id={person.id}
                    name={person.display_name}
                  />
                  {person.outcome && (
                    <small>
                      {person.outcome.error || t(statuses[person.outcome.status])}
                    </small>
                  )}
                </div>
                {editable(person) ? (
                  <Select
                    aria-label={t("permissionsUi.batchPersonRole", {
                      name: person.display_name,
                    })}
                    value={person.role ?? ""}
                    onChange={(event) => {
                      const value = event.target.value || undefined;
                      setPeople((list) =>
                        list.map((entry) =>
                          entry.id === person.id
                            ? { ...entry, role: value }
                            : entry,
                        ),
                      );
                    }}
                  >
                    <option value="">
                      {t("permissionsUi.batchUseDefault")}
                    </option>
                    {roles.map((option) => (
                      <option key={option} value={option}>
                        {roleLabel(option)}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <span className="subtle">
                    {(person.outcome?.status === "granted" ||
                      person.outcome?.status === "invited") &&
                      roleLabel(person.role ?? role)}
                  </span>
                )}
                <button
                  type="button"
                  className="icon"
                  aria-label={t("permissionsUi.batchRemovePerson", {
                    name: person.display_name,
                  })}
                  onClick={() =>
                    setPeople((list) =>
                      list.filter((entry) => entry.id !== person.id),
                    )
                  }
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {supportsDescendants && (
          <label className="permissions-check">
            <input
              type="checkbox"
              checked={includeDescendants}
              onChange={(event) => setIncludeDescendants(event.target.checked)}
            />
            {t("role.scope.descendants")}
          </label>
        )}
        <label>
          <span>
            {t("permissionsUi.note")}{" "}
            <small>{t("permissionsUi.optional")}</small>
          </span>
          <textarea
            value={message}
            maxLength={1000}
            rows={2}
            onChange={(event) => setMessage(event.target.value)}
          />
        </label>
        <Feedback message={error} tone="error" />
        <footer>
          <button type="button" onClick={cancel}>
            {t("dialog.close")}
          </button>
          <button
            className="primary"
            type="submit"
            disabled={!pending.length || busy}
          >
            {busy
              ? t("permissionsUi.inviting")
              : t("permissionsUi.batchSubmit", { count: pending.length })}
          </button>
        </footer>
      </fieldset>
    </form>
  );
}
