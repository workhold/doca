import { createThemedStyles } from "./theme";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { Dimensions, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Markdown, { renderRules } from "react-native-markdown-display";
import { Button } from "react-native-paper";
import { openAiHref } from "./ai-open";
import type { ChatAttachment } from "./ai-attachments";
import {
  deliveryCards,
  openDeliveryCard,
  type DeliveryCard,
  type TraceEvent,
  type TraceOperation,
} from "./ai-trace";
import {
  aiApprovalDetail,
  aiApprovalTitle,
  type MobileAIApproval,
} from "./ai-progress-label";

import { useI18n } from "./locale";
import { assetImageSource } from "./asset-image";
import { api } from "./api";
import type { Session } from "./session";

type Nav = {
  push: (path: string | { pathname: string; params?: Record<string, string> }) => void;
};

export type ApprovalItem = MobileAIApproval;

type Piece =
  | { type: "text"; text: string }
  | { type: "card"; card: DeliveryCard };

const width = Dimensions.get("window").width;
const mono = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

const useMarkdownStyles = createThemedStyles((colors, viewColor) => ({
  body: { color: colors.ink, fontSize: 16, lineHeight: 26 },
  text: { color: colors.ink, fontSize: 16, lineHeight: 26 },
  paragraph: { marginTop: 0, marginBottom: 10 },
  heading1: { color: colors.ink, fontSize: 22, lineHeight: 30, fontWeight: "700", marginTop: 8, marginBottom: 8 },
  heading2: { color: colors.ink, fontSize: 18, lineHeight: 26, fontWeight: "700", marginTop: 8, marginBottom: 6 },
  heading3: { color: colors.ink, fontSize: 16, lineHeight: 24, fontWeight: "700", marginTop: 6, marginBottom: 4 },
  heading4: { color: colors.ink, fontSize: 16, lineHeight: 24, fontWeight: "600", marginTop: 4, marginBottom: 4 },
  strong: { fontWeight: "700" },
  em: { fontStyle: "italic" },
  link: { color: colors.accent, textDecorationLine: "none" },
  blocklink: { borderBottomWidth: 0 },
  blockquote: {
    backgroundColor: viewColor("#f5f6f7", "raised"),
    borderLeftColor: colors.accent,
    borderLeftWidth: 3,
    borderColor: viewColor("#f5f6f7", "line"),
    marginLeft: 0,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  hr: { backgroundColor: colors.line, height: StyleSheet.hairlineWidth, marginVertical: 12 },
  bullet_list: { marginBottom: 8 },
  ordered_list: { marginBottom: 8 },
  list_item: { flexDirection: "row", alignItems: "flex-start", marginBottom: 4 },
  bullet_list_icon: { width: 18, marginLeft: 2, marginRight: 6, lineHeight: 26, color: colors.secondary },
  bullet_list_content: { flex: 1 },
  ordered_list_icon: { minWidth: 22, marginLeft: 0, marginRight: 6, lineHeight: 26, color: colors.secondary },
  ordered_list_content: { flex: 1 },
  code_inline: {
    fontFamily: mono,
    fontSize: 14,
    lineHeight: 20,
    backgroundColor: viewColor("#f2f3f5", "raised"),
    color: colors.ink,
    borderWidth: 0,
    padding: 0,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  code_block: {
    fontFamily: mono,
    fontSize: 13,
    lineHeight: 20,
    backgroundColor: viewColor("#f5f6f7", "raised"),
    color: colors.ink,
    borderWidth: 0,
    borderRadius: 8,
    padding: 12,
    marginBottom: 10,
  },
  fence: {
    fontFamily: mono,
    fontSize: 13,
    lineHeight: 20,
    backgroundColor: viewColor("#f5f6f7", "raised"),
    color: colors.ink,
    borderWidth: 0,
    borderRadius: 8,
    padding: 12,
    marginBottom: 10,
  },
  table: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 8, marginBottom: 10 },
  th: { flex: 1, padding: 8, backgroundColor: viewColor("#f7f8fa", "card"), fontWeight: "600" },
  tr: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line, flexDirection: "row" },
  td: { flex: 1, padding: 8 },
  image: { width: width - 64, height: 180, borderRadius: 8, marginBottom: 8 },
}));

export function AnswerBody({
  text,
  events,
  operations,
  router,
  session,
  onOpenAsset,
  onOpenFile,
}: {
  text: string;
  events: TraceEvent[];
  operations: TraceOperation[];
  router: Nav;
  session: Session | null;
  onOpenAsset: (file: ChatAttachment) => void;
  onOpenFile: (file: { id: string; name: string; mime?: string }) => void;
}) {
  const markdown = useMarkdownStyles();
  const styles = useStyles();
  const { t } = useI18n();
  const pieces = splitAnswer(
    text,
    deliveryCards(events, operations, t),
    t("mobile.ai.delivery.document"),
    t("mobile.ai.delivery.viewDocument"),
  );
  const images = [...new Map(events.flatMap(({ image }) => image ? [[image.assetId, image] as const] : [])).values()];
  if (!pieces.length && !images.length) return null;
  return (
    <View>
      {pieces.map((piece, index) =>
        piece.type === "text" ? (
          piece.text.trim() ? (
            <Markdown
              key={`text-${index}`}
              style={markdown}
              rules={{ image: (node, children, parent, styles, ...args) => {
                const src = node.attributes?.src;
                const sameSite = typeof src === "string" && (src.startsWith("/api/v1/") || (session && src.startsWith(`${session.origin}/api/v1/`)));
                const id = sameSite ? /\/api\/v1\/assets\/([\da-f-]{36})\/content(?:[?#]|$)/i.exec(src)?.[1] : undefined;
                if (!id || !session) return renderRules.image?.(node, children, parent, styles, ...args);
                const receipt = images.find((image) => image.assetId === id);
                return receipt
                  ? <GeneratedImage key={node.key} session={session} receipt={receipt} open={onOpenAsset} />
                  : <AssetImage key={node.key} session={session} id={id} name={node.attributes?.alt || t("mobile.ai.delivery.image")} open={onOpenAsset} />;
              } }}
              onLinkPress={(url) => {
                if (openAiHref(router, url)) return false;
                return true;
              }}
            >
              {piece.text}
            </Markdown>
          ) : null
        ) : (
          <DeliveryCardView key={piece.card.key} card={piece.card} onPress={() => {
            if (piece.card.file) onOpenFile(piece.card.file);
            else openDeliveryCard(router, piece.card);
          }} />
        ),
      )}
      {session ? images.filter((image) => !text.includes(`/assets/${image.assetId}/content`)).map((image) => (
        <GeneratedImage key={image.assetId} session={session} receipt={image} open={onOpenAsset} />
      )) : null}
    </View>
  );
}

type OpenImage = (file: ChatAttachment) => void;

function AssetImage({ session, id, name, open }: { session: Session; id: string; name: string; open: OpenImage }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={() => open({ id, filename: name, mime: "image/png", size: 0 })}>
      <Image source={assetImageSource(session, id)} style={styles.generated} contentFit="contain" accessibilityLabel={name} />
    </Pressable>
  );
}

function GeneratedImage({ session, receipt, open }: {
  session: Session; receipt: NonNullable<TraceEvent["image"]>; open: OpenImage;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const status = useQuery({
    queryKey: ["ai-image-status", session.origin, session.token, receipt.assetId],
    queryFn: ({ signal }) => api<{ ready: boolean; pending: boolean }>(`/ai/images/${receipt.assetId}/status`, { session, signal }),
    enabled: false,
  });
  const ready = receipt.ready || status.data?.ready;
  const validation = receipt.validation?.state;
  const label = validation === "passed" ? "chat.imageValidationPassed"
    : validation === "rejected" ? "chat.imageValidationFailed"
    : validation === "pending" ? "chat.imageAwaitingValidation" : "chat.imageValidationUnrecorded";
  return (
    <View style={styles.imageReceipt}>
      <Text style={ready ? styles.approvalDetail : styles.approvalTitle}>{t(ready ? label : "chat.imageReview")}</Text>
      {receipt.validation?.evidence ? <Text selectable style={styles.approvalDetail}>{receipt.validation.evidence}</Text> : null}
      {ready ? <AssetImage session={session} id={receipt.assetId} name={receipt.filename} open={open} /> : (
        <Button compact loading={status.isFetching} disabled={status.isFetching} onPress={() => void status.refetch()}>{t("workspace.refresh")}</Button>
      )}
      {status.isError ? <Text style={styles.approvalDetail}>{t("fileManager.readFailed")}</Text> : null}
    </View>
  );
}

export function ApprovalCards({
  items,
  busy,
  onDecide,
}: {
  items: { jobId: string; approval: ApprovalItem }[];
  busy: boolean;
  onDecide: (jobId: string, approvalId: string, approved: boolean) => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <View style={styles.approvals}>
      {items.map(({ jobId, approval }) => (
        <View key={approval.id} style={styles.approval}>
          <Text style={styles.approvalTitle}>
            {aiApprovalTitle(approval, t)}
          </Text>
          <Text style={styles.approvalDetail}>
            {aiApprovalDetail(approval, t)}
          </Text>
          {approval.preview ? (
            <Text style={styles.approvalPreview} numberOfLines={8}>
              {approval.preview}
            </Text>
          ) : null}
          <View style={styles.approvalActions}>
            <Pressable disabled={busy} style={styles.reject} onPress={() => onDecide(jobId, approval.id, false)}>
              <Text style={styles.rejectText}>{t("ticket.reject")}</Text>
            </Pressable>
            <Pressable disabled={busy} style={styles.approve} onPress={() => onDecide(jobId, approval.id, true)}>
              <Text style={styles.approveText}>{t("chat.approveContinue")}</Text>
            </Pressable>
          </View>
        </View>
      ))}
    </View>
  );
}

function DeliveryCardView({ card, onPress }: { card: Pick<DeliveryCard, "eyebrow" | "title">; onPress: () => void }) {
  const styles = useStyles();
  const { t } = useI18n();
  return (
    <Pressable collapsable={false} style={styles.card} onPress={onPress}>
      <View style={styles.cardCopy}>
        <Text style={styles.eyebrow}>{card.eyebrow}</Text>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {card.title}
        </Text>
      </View>
      <Text style={styles.arrow}>{t("common.open")}</Text>
    </Pressable>
  );
}

function splitAnswer(
  text: string,
  cards: DeliveryCard[],
  documentLabel: string,
  viewDocumentLabel: string,
): Piece[] {
  if (!text && !cards.length) return [];
  const used = new Set<string>();
  const pieces: Piece[] = [];
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const title = match[1] ?? "";
    const href = match[2] ?? "";
    const card = cardForLink(title, href, cards, documentLabel, viewDocumentLabel);
    if (!card) continue;
    const start = match.index ?? 0;
    if (start > cursor) pieces.push({ type: "text", text: text.slice(cursor, start) });
    if (!used.has(card.key)) {
      pieces.push({ type: "card", card });
      used.add(card.key);
    }
    cursor = start + match[0].length;
  }
  if (cursor < text.length) pieces.push({ type: "text", text: text.slice(cursor) });
  if (!pieces.length && text) pieces.push({ type: "text", text });
  for (const card of cards) {
    if (!used.has(card.key)) pieces.push({ type: "card", card });
  }
  return pieces;
}

function cardForLink(
  title: string,
  href: string,
  cards: DeliveryCard[],
  documentLabel: string,
  viewDocumentLabel: string,
): DeliveryCard | null {
  const found = cards.find((card) => card.href && sameHref(card.href, href));
  if (found) return { ...found, title: found.title || title };
  const document = /^(?:#|\/m)?\/r\/([a-f0-9-]{36})$/i.exec(href.trim()) ?? /\/r\/([a-f0-9-]{36})/i.exec(href);
  if (!document?.[1]) return null;
  return {
    key: `link:${document[1]}`,
    kind: "document",
    eyebrow: documentLabel,
    title: title || viewDocumentLabel,
    documentId: document[1],
    href,
  };
}

function sameHref(left: string, right: string) {
  return left.replace(/^#/, "") === right.replace(/^#/, "");
}

const useStyles = createThemedStyles((colors, viewColor) => ({
  generated: { width: "100%", aspectRatio: 1.2, borderRadius: 10, marginBottom: 8, backgroundColor: colors.bg },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 8,
    gap: 8,
  },
  cardCopy: { flex: 1, gap: 2 },
  eyebrow: { color: colors.muted, fontSize: 12 },
  cardTitle: { color: colors.ink, fontSize: 16, fontWeight: "600", lineHeight: 22 },
  arrow: { color: colors.accent, fontSize: 13, fontWeight: "600" },
  imageReceipt: { gap: 4, marginVertical: 6 },
  approvals: { gap: 8, paddingHorizontal: 12, paddingBottom: 8 },
  approval: {
    backgroundColor: viewColor("#fff", "card"),
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: 12,
    gap: 8,
  },
  approvalTitle: { color: colors.ink, fontSize: 15, fontWeight: "700" },
  approvalDetail: { color: colors.secondary, fontSize: 14, lineHeight: 20 },
  approvalPreview: { color: colors.ink, fontSize: 13, lineHeight: 20, backgroundColor: colors.bg, borderRadius: 8, padding: 8 },
  approvalActions: { flexDirection: "row", gap: 8 },
  reject: { flex: 1, height: 36, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: viewColor("#f2f3f5", "raised") },
  rejectText: { color: colors.ink, fontWeight: "600" },
  approve: { flex: 1, height: 36, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: colors.action },
  approveText: { color: colors.onAccent, fontWeight: "600" },
}));
