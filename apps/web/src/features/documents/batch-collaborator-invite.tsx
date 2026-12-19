import { useState } from "react";
import { Feedback } from "@web/shared/components/feedback.js";
import { Select } from "@web/shared/components/select.js";
import { UserBadge } from "@web/shared/components/user-badge.js";
import { useI18n } from "@web/shared/i18n.js";
import {
  CollaboratorPicker,
  type Collaborator,
} from "./collaborator-picker.js";

type Status = "granted" | "invited" | "existing" | "pending" | "unavailable";
export type BatchInvitationOutcome = {
  userId: string;
  status: Status;
  error?: string;
};
type Person = Collaborator & {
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
  const complete = people.filter(
    (person) => person.outcome && person.outcome.status !== "unavailable",
  );
  const submitted = new Set(complete.map((person) => person.id));
  const pending = people.filter((person) => !submitted.has(person.id));
  const outcomes = people.filter((person) => person.outcome);

  async function submit() {
    if (!pending.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await invite({
        message: message.trim(),
        members: pending.map((person) => ({
          userId: person.id,
          role,
          includeDescendants: !!supportsDescendants && includeDescendants,
        })),
      });
      const results = new Map(result.items.map((item) => [item.userId, item]));
      setPeople((list) =>
        list.map((person) => {
          const outcome = results.get(person.id);
          return outcome ? { ...person, outcome } : person;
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
          <CollaboratorPicker
            selected={pending}
            submitted={submitted}
            disabled={busy}
            change={(users) => setPeople([...complete, ...users])}
          />
          {pending.length === 50 && (
            <p className="subtle">{t("permissionsUi.batchLimit")}</p>
          )}
        </div>
        <label>
          {t("permissionsUi.grant")}
          <Select
            aria-label={t("permissionsUi.grant")}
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
        {!!outcomes.length && (
          <ul className="permissions-batch-people" aria-live="polite">
            {outcomes.map(({ id, display_name, outcome }) => (
              <li key={id}>
                <UserBadge passive id={id} name={display_name} />
                {outcome && (
                  <small>{outcome.error || t(statuses[outcome.status])}</small>
                )}
              </li>
            ))}
          </ul>
        )}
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
