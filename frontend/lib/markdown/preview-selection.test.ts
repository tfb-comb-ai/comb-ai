// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { blockForLine, selectionLines } from "./preview-selection";

const root = () => {
  const el = document.createElement("div");
  el.innerHTML =
    '<p data-source-line="1" data-source-end="2">甲<b>乙</b></p><ul><li data-source-line="4" data-source-end="4">丙</li><li data-source-line="5" data-source-end="6">丁</li></ul>';
  document.body.appendChild(el);
  return el;
};

const sel = (anchor: Node, focus: Node, text = "x") => ({
  anchorNode: anchor,
  focusNode: focus,
  isCollapsed: false,
  toString: () => text,
});

describe("预览选区 → 源码行", () => {
  it("两头各找最近的块，取并集", () => {
    const r = root();
    const b = r.querySelector("b")!.firstChild!;
    const li = r.querySelectorAll("li")[1]!.firstChild!;
    expect(selectionLines(sel(b, li), r)).toEqual([1, 6]);
  });
  it("空选区、不在这份预览里的是 null", () => {
    const r = root();
    expect(selectionLines(sel(r, r, "  "), r)).toBeNull();
    expect(selectionLines(sel(document.body, document.body), r)).toBeNull();
  });
  it("按行找块：起始行不超过它的最后一块", () => {
    const r = root();
    expect(blockForLine(r, 5)!.textContent).toBe("丁");
    expect(blockForLine(r, 3)!.tagName).toBe("P");
  });
});
