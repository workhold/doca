import type { Resource } from "@web/shared/api.js";
import type { MessageKey } from "@doca/i18n";
import { composingKey } from "../search/composition.js";

/** Single-modifier commands only. Leave IME and native editing controls alone. */
export function officeKey(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    composingKey(event) ||
    event.ctrlKey === event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    !(event.target instanceof Element) ||
    event.target.closest(
      'input,textarea,select,[role="dialog"],[role="search"],.rich-comment-composer',
    )
  )
    return "";
  return event.key.toLowerCase();
}

type Shortcut = readonly [MessageKey, string];
const editing: Shortcut[] = [
  ["toolbar.undo", "Z"],
  ["toolbar.redo", "Y"],
  ["doc.find", "F"],
  ["doc.replace", "H"],
];
const common: Shortcut[] = [
  ["doc.shortcuts.save", "S"],
  ...editing,
  ["toolbar.link", "K"],
];

export const richShortcuts: Shortcut[] = [
  ["doc.shortcuts.saveSnapshot", "S"],
  ...editing,
  ["toolbar.link", "K"],
  ["toolbar.bold", "B"],
  ["toolbar.italic", "I"],
  ["toolbar.underline", "U"],
  ["toolbar.alignLeft", "L"],
  ["toolbar.alignCenter", "E"],
  ["toolbar.alignRight", "R"],
];

export const officeShortcuts: Record<Resource["format"], Shortcut[]> = {
  markdown: [["doc.shortcuts.save", "S"], ...editing],
  canvas: [["doc.shortcuts.save", "S"], ...editing],
  rich_text: richShortcuts,
  spreadsheet: [
    ...common,
    ["doc.shortcuts.editCell", "F2"],
    ["doc.shortcuts.fillDown", "D"],
    ["doc.shortcuts.fillRight", "R"],
  ],
  presentation: [
    ...common,
    ["doc.shortcuts.newSlide", "M"],
    ["doc.shortcuts.duplicate", "D"],
  ],
};

export function shortcutLabel(key: string) {
  if (key === "F2") return key;
  return /Mac|iPhone|iPad/.test(navigator.platform)
    ? key === "Y"
      ? "⌘⇧Z"
      : "⌘" + key
    : "Ctrl+" + key;
}
