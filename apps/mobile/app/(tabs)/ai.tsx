import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Button } from "react-native-paper";
import { Conversation } from "../ai/[id]";
import { api } from "../../src/api";
import { getAiSession, setAiSession, subscribeAiSession } from "../../src/ai-session";
import { useAuth } from "../../src/auth";
import { EmptyState, LoadingState } from "../../src/chrome";
import { useI18n } from "../../src/locale";

type SessionRow = { id: string; title: string };
type Options = {
  defaultModel: string;
  models: { id: string }[];
  preferences?: { default_model?: string | null };
};

export default function AI() {
  const client = useQueryClient();
  const router = useRouter();
  const { t } = useI18n();
  const { session } = useAuth();
  const [picked, setPicked] = useState(getAiSession());
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const origin = session?.origin ?? "";
  const seenOrigin = useRef(origin);

  useEffect(() => subscribeAiSession(setPicked), []);

  useEffect(() => {
    if (seenOrigin.current === origin) return;
    seenOrigin.current = origin;
    setAiSession(null);
    setError("");
  }, [origin]);

  useEffect(() => {
    if (!session || picked) return;
    let cancel = false;
    void (async () => {
      try {
        const data = await api<SessionRow[] | { items: SessionRow[] }>("/ai/sessions?archived=false", { session });
        const rows = Array.isArray(data) ? data : data.items;
        if (cancel) return;
        if (rows[0]) {
          setAiSession(rows[0].id);
          return;
        }
        const options = await api<Options>("/ai/options", { session });
        const modelId = options.preferences?.default_model || options.defaultModel || options.models[0]?.id;
        if (!modelId || !options.models.length) throw new Error(t("chat.noModel"));
        const created = await api<{ id: string }>("/ai/sessions", { session, body: { title: t("chat.newChat"), modelId } });
        if (cancel) return;
        await client.invalidateQueries({ queryKey: ["ai-sessions", session.origin] });
        if (!cancel) setAiSession(created.id);
      } catch (reason) {
        if (!cancel) setError(reason instanceof Error ? reason.message : t("common.failed"));
      }
    })();
    return () => {
      cancel = true;
    };
  }, [attempt, client, picked, session, t]);

  if (error && !picked) {
    return (
      <View>
        <EmptyState title={error} />
        <Button onPress={() => { setError(""); setAttempt((current) => current + 1); }}>{t("shell.retry")}</Button>
        <Button onPress={() => router.push("/ai/settings")}>{t("chat.preferences")}</Button>
      </View>
    );
  }
  if (!picked || seenOrigin.current !== origin) return <LoadingState label={t("common.loading")} />;
  return <Conversation key={`${origin}:${picked}`} sessionId={picked} inTabs />;
}
