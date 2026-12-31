// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { catalogs } from "@doca/i18n";
import { LocaleProvider } from "@web/shared/i18n.js";
import { HubSkills } from "@web/features/ai/hub-skills.js";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@web/shared/api.js", () => ({ api }));
const messages = catalogs.en;
const path = "/admin/ai/hub/unified/official-skills";
function entry(id: string) {
  return {
    id,
    name: id,
    description: "Description " + id,
    content: "Body " + id,
    formats: [] as string[],
    enabled: true,
  };
}
const ordered = [
  "writing",
  "spreadsheet",
  "canvas",
  "presentation",
  "knowledge",
  "files",
];
const initial = {
  revision: 7,
  skills: [
    entry("files"),
    { ...entry("writing"), formats: ["rich_text"] },
    entry("canvas"),
    entry("knowledge"),
    entry("spreadsheet"),
    entry("presentation"),
  ],
};
const skillRow = (id: string) =>
  document.querySelector<HTMLElement>('[data-skill="' + id + '"]')!;
const button = (label: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label,
  )!;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const submit = () =>
  dialog().querySelector<HTMLButtonElement>("footer button.primary")!;
const field = (name: string) =>
  dialog().querySelector<HTMLInputElement | HTMLTextAreaElement>(
    '[name="' + name + '"]',
  )!;
async function click(button: HTMLElement) {
  expect(button).toBeTruthy();
  await act(async () => button.click());
}
async function type(name: string, value: string) {
  const input = field(name);
  const proto =
    input instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
let root: Root;
async function render() {
  await act(async () =>
    root.render(
      createElement(LocaleProvider, {
        initialLocale: "en",
        children: createElement(HubSkills),
      }),
    ),
  );
}
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  api.mockResolvedValue(initial);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  api.mockReset();
});
it("shows the four editor manuals first, separates custom skills and toggles through the skill CAS only", async () => {
  const user = entry("official-custom");
  const source = { ...initial, skills: [user, ...initial.skills] };
  api.mockResolvedValueOnce(source);
  await render();
  const sections = document.querySelectorAll(".ai-hub-skills .ai-hub-card");
  expect(sections).toHaveLength(2);
  expect(
    Array.from(
      sections[0]!.querySelectorAll<HTMLElement>("[data-skill]"),
      (e) => e.dataset.skill,
    ),
  ).toEqual(ordered);
  expect(sections[1]?.contains(skillRow(user.id))).toBe(true);
  await click(skillRow("files").querySelector('[role="switch"]')!);
  const expected = source.skills.map((s) =>
    s.id === "files" ? { ...s, enabled: false } : s,
  );
  expect(api).toHaveBeenCalledWith(path, "PUT", {
    revision: 7,
    skills: expected,
  });
  expect(api.mock.calls.every(([url]) => url === path)).toBe(true);
});
it("marks only the edited built-in fields plus previous overrides, and can request the latest defaults", async () => {
  const source = {
    ...initial,
    skills: initial.skills.map((s) =>
      s.id === "writing" ? { ...s, overrideFields: ["content"] } : s,
    ),
  };
  api.mockResolvedValue(source);
  await render();
  await click(button(messages["aiHub.skills.adjust"], skillRow("writing")));
  await type("name", "  Writing guide  ");
  await click(dialog().querySelector('[value="spreadsheet"]')!);
  await click(submit());
  const [, , request] = api.mock.calls.find(([, method]) => method === "PUT")!;
  const changed = request.skills.find(
    (s: { id: string }) => s.id === "writing",
  );
  expect(changed).toMatchObject({
    formats: ["rich_text", "spreadsheet"],
    name: "Writing guide",
    content: "Body writing",
  });
  expect([...changed.overrideFields].sort()).toEqual([
    "content",
    "formats",
    "name",
  ]);
  await click(button(messages["aiHub.skills.adjust"], skillRow("writing")));
  await click(button(messages["aiHub.skills.reset"], dialog()));
  expect(api.mock.calls.filter(([, method]) => method === "PUT")).toHaveLength(
    1,
  );
  await click(submit());
  const last = api.mock.calls.filter(([, method]) => method === "PUT").at(-1)!;
  expect(
    last[2].skills.find((s: { id: string }) => s.id === "writing")
      .overrideFields,
  ).toEqual([]);
});
it("requires nonblank skill text, supports custom format selection and sends no built-in override metadata", async () => {
  await render();
  await click(button(messages["aiHub.skills.add"]));
  await type("name", " Team guide ");
  await type("content", " Prepare a summary. ");
  await type("description", "    ");
  expect(submit().disabled).toBe(true);
  await type("description", " For our team ");
  await click(dialog().querySelector('[value="markdown"]')!);
  await click(dialog().querySelector('[value="canvas"]')!);
  await click(submit());
  const [, , request] = api.mock.calls.find(([, method]) => method === "PUT")!;
  expect(request.skills.at(-1)).toEqual({
    id: expect.stringMatching(/^custom-/),
    name: "Team guide",
    description: "For our team",
    content: "Prepare a summary.",
    enabled: true,
    formats: ["markdown", "canvas"],
  });
});
it("keeps a failed edit open and reports a localized conflict without exposing upstream content", async () => {
  api
    .mockResolvedValueOnce({
      ...initial,
      skills: [...initial.skills, entry("team")],
    })
    .mockRejectedValueOnce({
      message: "service-error-secret",
      payload: { message: "ai_hub_revision_conflict" },
    });
  await render();
  await click(button(messages["aiHub.edit"], skillRow("team")));
  await type("description", "Preserved draft");
  await click(submit());
  expect(field("description").value).toBe("Preserved draft");
  expect(dialog().textContent).toContain(messages["aiHub.conflict"]);
  expect(document.body.textContent).not.toContain("service-error-secret");
  expect(api).toHaveBeenCalledTimes(2);
});
it("keeps failed reads local and never displays raw server diagnostics", async () => {
  api.mockRejectedValueOnce(new Error("service-error-secret"));
  await render();
  expect(document.body.textContent).not.toContain("service-error-secret");
  expect(document.body.textContent).toContain(messages["aiHub.requestFailed"]);
  expect(api).toHaveBeenCalledTimes(1);
});
it("does not mark surrounding whitespace in the built-in manual as a content override when only the description changed", async () => {
  api.mockResolvedValueOnce({
    ...initial,
    skills: initial.skills.map((s) =>
      s.id === "canvas" ? { ...s, content: "\nOriginal format guide.\n" } : s,
    ),
  });
  await render();
  await click(button(messages["aiHub.skills.adjust"], skillRow("canvas")));
  await type("description", "Custom summary");
  await click(submit());
  const [, , request] = api.mock.calls.find(([, method]) => method === "PUT")!;
  expect(
    request.skills.find((s: { id: string }) => s.id === "canvas")
      .overrideFields,
  ).toEqual(["description"]);
});
