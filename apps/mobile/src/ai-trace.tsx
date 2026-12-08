import { createThemedStyles } from "./theme";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { htmlLang, type MessageKey, type MessageValues } from "@doca/i18n";
import type { AIProgress } from "../../../packages/core/src/modules/ai/progress";
import { openAiHref, openDocument } from "./ai-open";
import {
  aiEventDetail,
  aiEventLabel,
  aiApprovalTitle,
  aiApprovalDetail,
  aiPhaseLabel,
  completionPresentation,
  type MobileAIProgressEvent,
} from "./ai-progress-label";

import { useI18n } from "./locale";

type Nav = {
  push: (
    path: string | { pathname: string; params?: Record<string, string> },
  ) => void;
};
const taskStatus: Readonly<Partial<Record<string, MessageKey>>> = {
  queued: "chat.queued", failed: "chat.taskFailed", cancelled: "chat.stopped",
  interrupted: "chat.interrupted", awaiting_approval: "chat.waitApproval",
};

export type TraceEvent = MobileAIProgressEvent;

export type TraceOperation = {
  id: string;
  job_id: string;
  result?: {
    id?: string;
    resourceId?: string;
    title?: string;
    name?: string;
    format?: string;
    kind?: string;
    href?: string;
    path?: string;
    shared?: boolean;
    mime?: string;
  };
};

export type DeliveryCard = {
  key: string;
  kind: "library" | "document" | "file" | "image" | "folder" | "shared_folder";
  eyebrow: string;
  title: string;
  href?: string;
  documentId?: string;
  file?: { id: string; name: string; mime?: string };
};

type Translator = (key: MessageKey, values?: MessageValues) => string;

export function deliveryCards(
  events: TraceEvent[],
  operations: TraceOperation[],
  t: Translator,
): DeliveryCard[] {
  const cards: DeliveryCard[] = [];
  const seen = new Set<string>();
  const add = (card: DeliveryCard) => {
    if (seen.has(card.key)) return;
    seen.add(card.key);
    cards.push(card);
  };
  for (const event of events) {
    if (event.folder) {
      add({
        key: `folder:${event.folder.id}`,
        kind: event.folder.shared ? "shared_folder" : "folder",
        eyebrow: event.folder.shared
          ? t("mobile.ai.delivery.sharedFolder")
          : t("mobile.ai.delivery.folder"),
        title: event.folder.name,
        href: event.folder.href,
      });
    }
    if (event.file) {
      add({
        key: `file:${event.file.id}`,
        kind: event.file.mime?.startsWith("image/") ? "image" : "file",
        eyebrow: event.file.mime?.startsWith("image/")
          ? t("mobile.ai.delivery.image")
          : t("mobile.ai.delivery.file"),
        title: event.file.name,
        href: event.file.href,
        file: event.file.local ? undefined : { id: event.file.id, name: event.file.name, mime: event.file.mime },
      });
    }
    if (event.resourceId) {
      add({
        key: `doc:${event.resourceId}`,
        kind: "document",
        eyebrow: t("mobile.ai.delivery.document"),
        title:
          (event.kind === "text" || event.kind === "reasoning"
            ? event.text
            : String(event.data?.name ?? "")) ||
          t("mobile.ai.delivery.viewDocument"),
        documentId: event.resourceId,
      });
    }
  }
  for (const operation of operations) {
    const result = operation.result;
    if (!result) continue;
    if (
      result.kind === "file_folder" &&
      result.href &&
      (result.name || result.title)
    ) {
      add({
        key: `folder:${result.id ?? operation.id}`,
        kind: result.shared ? "shared_folder" : "folder",
        eyebrow: result.shared
          ? t("mobile.ai.delivery.sharedFolder")
          : t("mobile.ai.delivery.folder"),
        title: result.name || result.title || t("mobile.ai.delivery.folder"),
        href: result.href,
      });
      continue;
    }
    if (result.kind === "file_item" && (result.name || result.title)) {
      add({
        key: `file:${result.id ?? operation.id}`,
        kind: result.mime?.startsWith("image/") ? "image" : "file",
        eyebrow: result.mime?.startsWith("image/")
          ? t("mobile.ai.delivery.image")
          : t("mobile.ai.delivery.file"),
        title: result.name || result.title || t("mobile.ai.delivery.file"),
        href: result.href,
        file: result.id ? { id: result.id, name: result.name || result.title || t("mobile.ai.delivery.file"), mime: result.mime } : undefined,
      });
      continue;
    }
    const id = result.id || result.resourceId;
    if (!id || !result.title) continue;
    add({
      key: `${result.kind === "library" ? "library" : "doc"}:${id}`,
      kind: result.kind === "library" ? "library" : "document",
      eyebrow:
        result.kind === "library"
          ? t("shell.kind.library")
          : result.format || t("mobile.ai.delivery.document"),
      title: result.title,
      documentId: id,
    });
  }
  return cards;
}

export function AiTrace({
  router,
  events,
  reasoning,
  answer,
  progress,
  status,
}: {
  router: Nav;
  events: TraceEvent[];
  reasoning?: string;
  answer?: string;
  progress?: Partial<AIProgress>;
  status?: string;
}) {
  const styles = useStyles();
  const { locale, t } = useI18n();
  const steps = events.filter(
    (event) => event.kind === "tool" || event.kind === "status",
  );
  const thought =
    reasoning?.trim() ||
    events
      .flatMap((event) =>
        event.kind === "reasoning" && event.text.trim()
          ? [event.text.trim()]
          : [],
      )
      .join("\n");
  const running = status === "running" || status === "queued";
  const finished = completionPresentation(progress);
  const statusKey = status ? taskStatus[status] : undefined;
  const statusText = status === "completed" ? {
    done: t("chat.completed"), "waiting-choice": t("chat.waitingChoice"),
    "waiting-access": t("chat.waitingAccess"), "waiting-input": t("chat.waitingInput"),
  }[finished] : status === "running" || status === "awaiting_dependency" ? aiPhaseLabel(progress, t) : statusKey ? t(statusKey) : undefined;
  const decisions = progress?.approvals?.filter((approval) => approval.state !== "pending") ?? [];
  const hasDetails = !!(steps.length || progress?.plan || progress?.review || decisions.length);
  const hasAnswer = !!answer?.trim() && !running;
  const [stepsOpen, setStepsOpen] = useState(!hasAnswer);
  const [thoughtOpen, setThoughtOpen] = useState(!hasAnswer);
  const previous = useRef(hasAnswer);
  useEffect(() => {
    if (hasAnswer && !previous.current) {
      setStepsOpen(false);
      setThoughtOpen(false);
    }
    previous.current = hasAnswer;
  }, [hasAnswer]);
  const open = stepsOpen;
  const thoughtVisible = thoughtOpen;
  if (!hasDetails && !thought && !statusText) return null;
  return (
    <View style={styles.wrap}>
      {statusText ? <Text style={styles.stepText} accessibilityLiveRegion="polite">{statusText}</Text> : null}
      {thought ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: thoughtVisible }}
          onPress={() => setThoughtOpen((value) => !value)}
          style={styles.chain}
        >
          <Text style={styles.chainTitle}>
            {running && !steps.length
              ? t("chat.thinking")
              : t("mobile.ai.thinkingProcess")}
          </Text>
          <Text style={styles.chainToggle}>
            {thoughtVisible ? t("mobile.ai.collapse") : t("mobile.ai.expand")}
          </Text>
        </Pressable>
      ) : null}
      {thought && thoughtVisible ? (
        <Text style={styles.thought}>{thought}</Text>
      ) : null}
      {hasDetails ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setStepsOpen((value) => !value)}
          style={styles.chain}
        >
          <Text style={styles.chainTitle}>
            {running ? t("mobile.ai.executing") : steps.length ? t("mobile.ai.executedSteps", { count: steps.length }) : t("chat.plan")}
          </Text>
          <Text style={styles.chainToggle}>
            {open ? t("mobile.ai.collapse") : t("mobile.ai.expand")}
          </Text>
        </Pressable>
      ) : null}
      {open ? steps.map((step) => {
        const when = new Date(step.at);
        const halted = step.status === "loading" && !running;
        return (
            <Pressable
              key={step.id}
              style={styles.step}
              disabled={!step.resourceId}
              accessibilityRole={step.resourceId ? "link" : undefined}
              onPress={() => openDocument(router, step.resourceId)}
            >
              <Text
                style={[
                  styles.mark,
                  step.status === "error" && styles.markError,
                ]}
              >
                {halted ? "–" : step.status === "loading"
                  ? "…"
                  : step.status === "error"
                    ? "!"
                    : "✓"}
              </Text>
              <View style={styles.stepCopy}>
                <View style={styles.stepHeader}>
                  <Text style={styles.stepText}>{aiEventLabel(step, t)}</Text>
                  {Number.isFinite(when.getTime()) ? <Text style={styles.stepDetail}>{when.toLocaleTimeString(htmlLang(locale), { hour: "2-digit", minute: "2-digit" })}</Text> : null}
                </View>
                {aiEventDetail(step, t) ? (
                  <Text style={styles.stepDetail}>
                    {aiEventDetail(step, t)}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
      }) : null}
      {open && progress?.plan ? <View style={styles.section}>
        <Text style={styles.stepText}>{progress.plan.goal}</Text>
        {progress.plan.steps.map((step, index) => <Text key={index} style={styles.stepDetail}>{index + 1}. {step}</Text>)}
        {progress.plan.criteria.length ? <Text style={styles.stepText}>{t("chat.criteria")}</Text> : null}
        {progress.plan.criteria.map((criterion, index) => <Text key={index} style={styles.stepDetail}>• {criterion}</Text>)}
      </View> : null}
      {open && progress?.review ? <View style={styles.section}>
        <Text style={styles.stepText}>{t(progress.review.verdict === "pass" ? "ai.progress.event.reviewPassed" : "ai.progress.event.reviewNeedsAction")}</Text>
        <Text style={styles.stepDetail}>{progress.review.summary}</Text>
        {progress.review.checks?.map((check, index) => <View key={index}>
          <Text style={styles.stepText}>{check.passed ? "✓" : "!"} {check.requirement}</Text>
          <Text style={styles.stepDetail}>{check.evidence}</Text>
        </View>)}
      </View> : null}
      {open ? decisions.map((approval) => <View key={approval.id} style={styles.section}>
        <Text style={styles.stepText}>{t(approval.state === "approved" ? "chat.approved" : "ticket.rejected")} · {aiApprovalTitle(approval, t)}</Text>
        <Text style={styles.stepDetail}>{aiApprovalDetail(approval, t)}</Text>
      </View>) : null}
    </View>
  );
}

export function openDeliveryCard(router: Nav, card: DeliveryCard) {
  if (card.href && openAiHref(router, card.href)) return;
  if (card.kind === "library" && card.documentId) {
    router.push({
      pathname: "/library/[id]",
      params: { id: card.documentId, title: card.title },
    });
    return;
  }
  openDocument(router, card.documentId);
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  wrap: { marginBottom: 8, gap: 6 },
  chain: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chainTitle: { color: colors.secondary, fontSize: 13 },
  chainToggle: { color: colors.accent, fontSize: 13 },
  thought: { color: colors.secondary, fontSize: 13, lineHeight: 20, paddingHorizontal: 4 },
  step: { flexDirection: "row", gap: 8, paddingHorizontal: 4, paddingVertical: 3 },
  mark: { width: 16, color: colors.accent, fontSize: 13 },
  markError: { color: colors.danger },
  stepCopy: { flex: 1 },
  stepHeader: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 4 },
  section: { padding: 8, gap: 4, backgroundColor: colors.bg, borderRadius: 8 },
  stepText: { color: colors.ink, fontSize: 13, lineHeight: 18 },
  stepDetail: { color: colors.secondary, fontSize: 12, marginTop: 2 },
}));
