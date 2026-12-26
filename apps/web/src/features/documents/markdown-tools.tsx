import { Toolbar, type ToolbarProps } from "@smartdoca/markdown";
import MarkdownPreview from "./markdown-preview.js";

const Empty = () => null;

// Keep the editor selection when clicking a formatting control.
export function MarkdownTools(props: ToolbarProps) {
  return (
    <div
      className="doca-markdown markdown-toolbar"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) e.preventDefault();
      }}
    >
      <Toolbar {...props} hostActions={undefined} />
    </div>
  );
}
export const markdownComponents = {
  Header: Empty,
  Footer: Empty,
  Toolbar: MarkdownTools,
  Preview: MarkdownPreview,
};
