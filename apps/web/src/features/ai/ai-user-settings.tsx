import { useI18n } from "@web/shared/i18n.js";
import { useState } from "react";
import { Switch } from "antd";
import { Dialog } from "@web/features/documents/dialogs.js";

export type AIConversationPreferences = {
  autoDocument: boolean;
  showSteps: boolean;
  completionSound: boolean;
};

const storageKey = "doca.ai.conversation-preferences";

export const defaultAIConversationPreferences: AIConversationPreferences = {
  autoDocument: true,
  showSteps: true,
  completionSound: false,
};

export function readAIConversationPreferences(): AIConversationPreferences {
  if (typeof localStorage === "undefined")
    return defaultAIConversationPreferences;
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (!raw || typeof raw !== "object")
      return defaultAIConversationPreferences;
    return {
      autoDocument: raw.autoDocument !== false,
      showSteps: raw.showSteps !== false,
      completionSound: raw.completionSound === true,
    };
  } catch {
    return defaultAIConversationPreferences;
  }
}

export function writeAIConversationPreferences(
  value: AIConversationPreferences,
) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Private browsing or a disabled storage implementation should not block chat.
  }
}

export function AIUserSettings({
  close,
  value,
  onChange,
}: {
  options?: unknown;
  close: () => void;
  openSession?: (id: string) => Promise<void> | void;
  value?: AIConversationPreferences;
  onChange?: (value: AIConversationPreferences) => void;
}) {
  const { t } = useI18n();
  const [preferences, setPreferences] = useState<AIConversationPreferences>(
    value ?? readAIConversationPreferences(),
  );
  const update = (key: keyof AIConversationPreferences, enabled: boolean) => {
    const next = { ...preferences, [key]: enabled };
    setPreferences(next);
    writeAIConversationPreferences(next);
    onChange?.(next);
  };
  const rows: {
    key: keyof AIConversationPreferences;
    title: string;
    help: string;
  }[] = [
    {
      key: "autoDocument",
      title: t("chat.aiPreferencesAutoDocument"),
      help: t("chat.aiPreferencesAutoDocumentHelp"),
    },
    {
      key: "showSteps",
      title: t("chat.aiPreferencesShowSteps"),
      help: t("chat.aiPreferencesShowStepsHelp"),
    },
    {
      key: "completionSound",
      title: t("chat.aiPreferencesCompletionSound"),
      help: t("chat.aiPreferencesCompletionSoundHelp"),
    },
  ];
  return (
    <Dialog
      title={t("chat.aiPreferencesTitle")}
      close={close}
      className="ai-preferences-dialog"
    >
      <div className="ai-conversation-preferences">
        {rows.map((row) => (
          <label className="ai-preference-row" key={row.key}>
            <span>
              <strong>{row.title}</strong>
              <small>{row.help}</small>
            </span>
            <Switch
              size="small"
              checked={preferences[row.key]}
              onChange={(enabled) => update(row.key, enabled)}
            />
          </label>
        ))}
      </div>
    </Dialog>
  );
}
