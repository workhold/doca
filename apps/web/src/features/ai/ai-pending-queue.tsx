import { ArrowUp, Pencil, X } from "lucide-react";
import { Button } from "antd";
import { useI18n } from "@web/shared/i18n.js";
import {
  previewQuestion,
  type PendingSendItem,
} from "@web/features/ai/ai-session-ux.js";

export function AIPendingQueue({
  items,
  pausedIds,
  waiting,
  onEdit,
  onWithdraw,
  onBump,
}: {
  items: PendingSendItem[];
  pausedIds: ReadonlySet<string>;
  waiting?: boolean;
  onEdit: (item: PendingSendItem) => void;
  onWithdraw: (id: string) => void;
  onBump: (item: PendingSendItem) => void;
}) {
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <div className="ai-pending-list" aria-label="待发送">
      <div className="ai-pending-heading">
        待发送 {items.length} 条
        {!pausedIds.size && (waiting ? " · 回复结束后依次发出" : " · 即将发出")}
      </div>
      {items.map((item, index) => {
        const paused = pausedIds.has(item.id);
        const sendLabel = waiting
          ? "停止当前回复并立即发送"
          : paused
            ? t("chat.retrySend")
            : "立即发送";
        return (
          <div className="ai-pending-item" key={item.id}>
            <span className="ai-pending-index">{index + 1}</span>
            {paused && <span>{t("chat.sendFailed")}</span>}
            <span className="ai-pending-text" title={item.text}>
              {previewQuestion(item.text, 72)}
              {!!item.attachments.length && (
                <em> · {item.attachments.length} 个附件</em>
              )}
            </span>
            <Button
              type="text"
              size="small"
              title={sendLabel}
              aria-label={sendLabel}
              onClick={() => onBump(item)}
            >
              <ArrowUp size={13} />
            </Button>
            <Button
              type="text"
              size="small"
              title="撤回修改"
              aria-label="撤回修改"
              onClick={() => onEdit(item)}
            >
              <Pencil size={13} />
            </Button>
            <Button
              type="text"
              size="small"
              title="撤回"
              aria-label="撤回"
              onClick={() => onWithdraw(item.id)}
            >
              <X size={13} />
            </Button>
          </div>
        );
      })}
    </div>
  );
}
