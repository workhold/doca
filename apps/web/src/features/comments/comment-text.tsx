import { useEffect, useRef, useState } from "react";
import { api, type Detail } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { DocumentInlineReference } from "@web/features/documents/document-inline-reference.js";
import { commentLinks } from "./comment-links.js";

// Share simultaneous reads only. Never cache a private title across viewers.
const pending = new Map<string, Promise<string>>();
function readTitle(id: string, viewer: string) {
  const key = `${viewer}:${id}`;
  const current = pending.get(key);
  if (current) return current;
  const request = api<Detail>(`/resources/${id}`)
    .then(({ resource }) =>
      resource.kind === "document" ? resource.title : "",
    )
    .catch(() => "")
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

function CommentReference({
  id,
  href,
  viewer,
}: {
  id: string;
  href: string;
  viewer: string;
}) {
  const { t } = useI18n();
  const anchor = useRef<HTMLAnchorElement>(null);
  const [title, setTitle] = useState("");
  useEffect(() => {
    const link = anchor.current;
    if (!link) return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!active || !entry?.isIntersecting) return;
      observer.disconnect();
      void readTitle(id, viewer).then((label) => {
        if (active) setTitle(label);
      });
    });
    observer.observe(link);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [id, viewer]);
  return (
    <DocumentInlineReference
      href={href}
      anchorRef={anchor}
      title={title || href}
    >
      <span>{title || t("workspace.kind.document")}</span>
    </DocumentInlineReference>
  );
}

export function CommentText({
  text,
  viewer,
}: {
  text: string;
  viewer: string;
}) {
  return (
    <span>
      {commentLinks(text).map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <CommentReference
            key={`${viewer}:${part.id}:${i}`}
            {...part}
            viewer={viewer}
          />
        ),
      )}
    </span>
  );
}
