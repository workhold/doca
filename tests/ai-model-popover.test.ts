// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("leaves the model card as the only surface without stripping other AntD menus", () => {
  const style = document.createElement("style");
  style.textContent = `
    .ant-popover { filter: drop-shadow(0 1px 4px #0002); }
    .ant-popover-container { padding: 12px; background: white; border-radius: 8px; }
    ${readFileSync("apps/web/src/features/ai/ai.css", "utf8")}
  `;
  const menu = (id: string, content: string) => `
    <div class="ant-popover" id="${id}">
      <div class="ant-popover-arrow"></div>
      <div class="ant-popover-container">
        <div class="ant-popover-content">${content}</div>
      </div>
    </div>`;
  const panel = document.createElement("div");
  panel.innerHTML =
    menu("picker", '<div class="ai-model-pop"></div>') + menu("other", "Other");
  document.head.append(style);
  document.body.append(panel);
  try {
    const css = (selector: string) =>
      getComputedStyle(panel.querySelector(selector)!);
    const wrapper = css("#picker .ant-popover-container");
    expect(css("#picker").filter).toBe("none");
    expect(wrapper.padding).toBe("0px");
    expect(wrapper.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(wrapper.borderRadius).toMatch(/^0(px)?$/);
    expect(wrapper.boxShadow).toBe("none");
    expect(css("#picker .ant-popover-arrow").display).toBe("none");
    const card = css("#picker .ai-model-pop");
    expect(card.width).toBe("248px");
    expect(card.boxShadow).toContain("px");
    expect(css("#other").filter).toContain("drop-shadow");
    expect(css("#other .ant-popover-container").padding).toBe("12px");
  } finally {
    style.remove();
    panel.remove();
  }
});
