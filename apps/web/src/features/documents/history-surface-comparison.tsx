import { Suspense, useMemo, useState } from "react";
import type { MessageKey } from "@doca/i18n";
import { useI18n } from "@web/shared/i18n.js";
import { SurfacePreview } from "./history-snapshot.js";
import type { SurfacePreviewData } from "./surface-preview.js";
import {
  surfaceChanges,
  type SurfaceIndex,
  type SurfaceItem,
} from "./history-surface-diff.js";

const objectTypes = new Map<string, MessageKey>([
  ["text", "record.objectText"],
  ["rect", "record.objectRect"],
  ["line", "record.objectLine"],
  ["table", "record.objectTable"],
  ["chart", "record.objectChart"],
  ["image", "record.objectImage"],
  ["shape", "record.objectShape"],
  ["group", "record.objectGroup"],
]);

function Item({ item }: { item?: SurfaceItem }) {
  const { t } = useI18n();
  if (!item) return <span>—</span>;
  const label = [
    item.page && t("record.slideNumber", { page: item.page }),
    item.objectType &&
      t(objectTypes.get(item.objectType.toLowerCase()) ?? "record.objectOther"),
    item.label,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="change-item">
      <strong title={label}>{label}</strong>
      <span title={item.value}>{item.value}</span>
    </span>
  );
}

export function SurfaceComparison({
  id,
  before,
  after,
}: {
  id: string;
  before: SurfacePreviewData;
  after: SurfacePreviewData;
}) {
  const { t } = useI18n();
  const [left, setLeft] = useState<SurfaceIndex | null>();
  const [right, setRight] = useState<SurfaceIndex | null>();
  const [active, setActive] = useState<number | null>(0);
  const [limit, setLimit] = useState(50);
  const comparable =
    before.format === after.format && before.epochId === after.epochId;
  const changes = useMemo(
    () => (left && right ? surfaceChanges(left, right) : []),
    [left, right],
  );
  const selected = active === null ? undefined : changes[active];
  // A missing cell can still be located on the other side when its row
  // and column both exist there. Never jump to another record at the same A1.
  const cell = selected?.before?.target ?? selected?.after?.target;
  const pairedCell = cell?.kind === "cell" ? cell : undefined;
  const summary =
    !comparable || left === null || right === null
      ? t("record.visualDiff")
      : !left || !right
        ? t("common.loading")
        : changes.length
          ? t("record.surfaceChanges", { total: changes.length })
          : t("record.sameSurface");
  return (
    <>
      <div className="surface-summary" role="status">
        {summary}
      </div>
      {changes.length > 0 && (
        <div className="surface-changes">
          {changes.slice(0, limit).map(({ before, after, moved }, i) => {
            const kind = !before ? "added" : !after ? "removed" : "modified";
            const label = !before
              ? t("record.added")
              : !after
                ? t("record.removed")
                : moved
                  ? t("record.moved")
                  : before.value === after.value && before.label === after.label
                    ? t("record.properties")
                    : t("record.modified");
            return (
              <button
                key={i}
                className={kind}
                aria-pressed={active === i}
                onClick={() => setActive(active === i ? null : i)}
              >
                <Item item={before} />
                <b>{label}</b>
                <Item item={after} />
              </button>
            );
          })}
          {changes.length > limit && (
            <button onClick={() => setLimit(limit + 50)}>
              {t("common.more")}
            </button>
          )}
        </div>
      )}
      <div className="comparison-originals">
        {[before, after].map((surface, i) => (
          <div className="version-preview" key={i}>
            <Suspense fallback={<p>{t("common.loading")}</p>}>
              <SurfacePreview
                id={id}
                surface={surface}
                onIndex={comparable ? (i ? setRight : setLeft) : undefined}
                target={
                  (i ? selected?.after?.target : selected?.before?.target) ??
                  pairedCell
                }
              />
            </Suspense>
          </div>
        ))}
      </div>
    </>
  );
}
