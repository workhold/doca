// @vitest-environment jsdom
import { act, createElement as h, createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RichTextEditor, type RichTextEditorHandle } from "@smartdoca/slate";
import { Editor, Transforms } from "slate";
import { LocaleProvider } from "@web/shared/i18n.js";
import { EditorToolbar } from "@web/features/documents/editor-toolbar.js";

let cleanup = () => {};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mount(phone = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
    unobserve() {}
  });
  const viewport = Object.assign(new EventTarget(), {
    width: 375, height: window.innerHeight, offsetLeft: 0, offsetTop: 0,
  });
  vi.stubGlobal("visualViewport", viewport);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  const openLinkRef = createRef<() => void>();
  let api!: RichTextEditorHandle;
  function Fixture() {
    const [handle, setHandle] = useState<RichTextEditorHandle | null>(null);
    return h("div", null,
      h(RichTextEditor, {
        initialValue: [{ id: "p", type: "paragraph", children: [{ text: "one two" }] }],
        onReady: ready => { api = ready; setHandle(ready); },
      }),
      h(EditorToolbar, { handle, disabled: !handle, phone, openLinkRef }),
    );
  }
  await act(() => root.render(h(LocaleProvider, { initialLocale: "en", children: h(Fixture) })));
  const toolbar = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="Document toolbar"]')!;
  return { host, toolbar, api, viewport, openLinkRef };
}

it("keeps the default toolbar in its slot and the phone toolbar above the visible keyboard", async () => {
  const standard = await mount(false);
  expect(standard.host.contains(standard.toolbar)).toBe(true);
  cleanup();
  const { toolbar, viewport, host } = await mount();
  expect(host.contains(toolbar)).toBe(false);
  viewport.height -= 280;
  viewport.offsetTop = 48;
  viewport.dispatchEvent(new Event("resize"));
  expect(toolbar.style.bottom).toBe("232px");
  viewport.offsetTop = 100;
  viewport.dispatchEvent(new Event("scroll"));
  expect(toolbar.style.bottom).toBe("180px");
});

it("formats only the selected text through a phone group, and undo restores the paragraph", async () => {
  const { api, toolbar } = await mount();
  await act(() => {
    Transforms.select(api.editor, {
      anchor: { path: [0, 0], offset: 4 },
      focus: { path: [0, 0], offset: 7 },
    });
  });
  const format = Array.from(toolbar.querySelectorAll("button")).find(b => b.textContent === "Aa");
  expect(format).toBeDefined();
  await act(() => format!.click());
  const bold = toolbar.querySelector<HTMLButtonElement>('button[aria-label="Bold"]')!;
  await act(() => {
    bold.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    Transforms.deselect(api.editor);
    bold.click();
  });
  expect(api.getValue()[0]).toMatchObject({ children: [{ text: "one " }, { text: "two", bold: true }] });
  expect(Editor.string(api.editor, api.editor.selection!)).toBe("two");
  await act(() => toolbar.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')!.click());
  expect(api.getValue()[0]).toMatchObject({ children: [{ text: "one two" }] });
});

it.each([false, true])("opens and focuses the link form from the editor shortcut (phone = %s)", async phone => {
  const { api, toolbar, openLinkRef } = await mount(phone);
  await act(() => {
    Transforms.select(api.editor, { path: [0, 0], offset: 4 });
    openLinkRef.current?.();
  });
  expect(document.activeElement).toBeInstanceOf(HTMLInputElement);
  expect(toolbar.contains(document.activeElement)).toBe(true);
  expect(document.activeElement?.closest("details")?.open).toBe(true);
  if (phone) {
    await act(() => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(toolbar.querySelector("form")).toBeNull();
  }
});

it("closes the phone group and blurs an active text field when hiding the keyboard", async () => {
  const { host, toolbar } = await mount();
  const field = host.appendChild(document.createElement("textarea"));
  field.focus();
  await act(() => toolbar.querySelector<HTMLButtonElement>('button[aria-label="Alignment"]')!.click());
  expect(toolbar.querySelector('button[aria-label="Align center"]')).not.toBeNull();
  await act(() => toolbar.querySelector<HTMLButtonElement>('button[aria-label="Hide keyboard"]')!.click());
  expect(toolbar.querySelector('button[aria-label="Align center"]')).toBeNull();
  expect(document.activeElement).not.toBe(field);
});

it("places a mention trigger after a word where document mentions can match it", async () => {
  const { api, toolbar } = await mount();
  await act(async () => {
    Transforms.select(api.editor, { path: [0, 0], offset: 7 });
  });
  await act(async () => {
    toolbar.querySelector<HTMLButtonElement>('button[aria-label="Mention someone"]')!.click();
  });
  expect(Editor.string(api.editor, [])).toBe("one two @");
});

it("releases the keyboard for the media dialog and preserves its focus events", async () => {
  const { toolbar, api } = await mount();
  await act(async () => {
    Transforms.select(api.editor, { path: [0, 0], offset: 4 });
  });
  await act(async () => api.commands.focus());
  const input = document.activeElement;
  expect(input).not.toBe(document.body);
  await act(() => toolbar.querySelector<HTMLButtonElement>('button[aria-label="Image / video"]')!.click());
  expect(document.activeElement).not.toBe(input);
  expect(api.editor.selection?.anchor.offset).toBe(4);
  const dialog = document.querySelector('[role="dialog"][aria-label="Add an image or video"]')!;
  expect(dialog).not.toBeNull();
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  dialog.querySelector("button")!.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(false);
});
