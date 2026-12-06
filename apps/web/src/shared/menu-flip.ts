import { useEffect, type RefObject } from "react";

/**
 * A row menu opens upwards when there is no room below it.
 *
 * 问题：列表行里的"…"菜单固定向下弹（`.menu > div { top: 35px }`）。点靠近列表底部的行时，菜单会伸到
 * 滚动区的可视范围之外，只露出压在行内的一截；滚动区不会为它让出空间。
 *
 * 做法：`<details>` 打开时量一次——菜单如果超出最近那个会裁剪的滚动容器（没有则是窗口）的可视范围，
 * 就给 `<details>` 加上 `flip-up` 类，由 CSS 把菜单弹到上方。只在确实放不下时才翻，上面的行照旧向下弹。
 */
const FLIP_UP = "flip-up";

/** 最近的会裁剪的滚动容器；没有就返回 null（按窗口量）。 */
function clippingContainer(element: HTMLElement): HTMLElement | null {
  for (let e = element.parentElement; e; e = e.parentElement) {
    const { overflowY } = getComputedStyle(e);
    if (/(auto|scroll|hidden|clip)/.test(overflowY)) return e;
  }
  return null;
}

/**
 * Attach to a `<details class="menu">` whose menu must not run past the bottom of its scrolling list.
 * 挂在带 `.menu` 的 `<details>` 上：菜单打开放不下时向上弹。
 */
export function useMenuFlipsUp(ref: RefObject<HTMLDetailsElement | null>): void {
  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const place = (): void => {
      details.classList.remove(FLIP_UP);
      if (!details.open) return;
      const menu = details.lastElementChild;
      if (!(menu instanceof HTMLElement)) return;
      const box = clippingContainer(details);
      const limit = box ? box.getBoundingClientRect().bottom : window.innerHeight;
      // The menu starts 35px below the row's top, as the stylesheet places it.
      if (details.getBoundingClientRect().top + menu.offsetHeight + 35 > limit) details.classList.add(FLIP_UP);
    };
    details.addEventListener("toggle", place);
    return () => {
      details.removeEventListener("toggle", place);
      details.classList.remove(FLIP_UP);
    };
  }, [ref]);
}
