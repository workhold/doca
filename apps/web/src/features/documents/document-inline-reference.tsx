import { FileText } from "lucide-react";
import type { ReactNode, Ref } from "react";

export function DocumentInlineReference({
  href,
  children,
  anchorRef,
  title,
}: {
  href: string;
  children: ReactNode;
  anchorRef?: Ref<HTMLAnchorElement>;
  title?: string;
}) {
  return (
    <span className="document-inline-reference">
      <a
        ref={anchorRef}
        href={href}
        title={title}
        target="_blank"
        rel="noopener noreferrer"
        onMouseDown={(event) => event.preventDefault()}
      >
        <FileText size={15} />
        {children}
      </a>
    </span>
  );
}
