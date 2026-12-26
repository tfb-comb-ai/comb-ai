import { describe, expect, it } from "vitest";

import { fromClip, innermost, isTextEditing, shortcutOf, toClip } from "./editor-shortcuts";

const key = (
  k: string,
  mods: Partial<Record<"meta" | "ctrl" | "shift" | "alt", boolean>> = {},
) => ({
  key: k,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
});

describe("快捷键", () => {
  it("Mac 和 Windows 的撤销、重做都认", () => {
    expect(shortcutOf(key("z", { meta: true }))).toBe("undo");
    expect(shortcutOf(key("z", { ctrl: true }))).toBe("undo");
    expect(shortcutOf(key("Z", { meta: true, shift: true }))).toBe("redo");
    expect(shortcutOf(key("z", { ctrl: true, shift: true }))).toBe("redo");
    expect(shortcutOf(key("y", { ctrl: true }))).toBe("redo");
  });

  it("不带修饰键、带 Alt、别的字母都不算", () => {
    expect(shortcutOf(key("z"))).toBeNull();
    expect(shortcutOf(key("z", { ctrl: true, alt: true }))).toBeNull();
    expect(shortcutOf(key("c", { meta: true }))).toBeNull();
  });
});

describe("焦点在能打字的地方", () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}) => ({
    tagName,
    closest: () => null,
    ...extra,
  });
  it("输入框、多行文本、可编辑区、代码编辑器里的按键归它们自己", () => {
    expect(isTextEditing(el("INPUT"))).toBe(true);
    expect(isTextEditing(el("INPUT", { type: "search" }))).toBe(true);
    expect(isTextEditing(el("TEXTAREA"))).toBe(true);
    expect(isTextEditing(el("DIV", { isContentEditable: true }))).toBe(true);
    expect(isTextEditing(el("DIV", { closest: () => ({}) }))).toBe(true);
  });
  it("勾选框、按钮、画布上的节点交给编辑器", () => {
    expect(isTextEditing(el("INPUT", { type: "checkbox" }))).toBe(false);
    expect(isTextEditing(el("BUTTON"))).toBe(false);
    expect(isTextEditing(el("DIV"))).toBe(false);
    expect(isTextEditing(null)).toBe(false);
  });
});

describe("几个编辑器套在一起", () => {
  it("挑最里层的", () => {
    const tree: Record<string, string[]> = {
      page: ["page", "explorer", "chart"],
      explorer: ["explorer", "chart"],
      chart: ["chart"],
    };
    const contains = (outer: string, inner: string) => tree[outer].includes(inner);
    expect(innermost(["page", "explorer"], contains)).toBe("explorer");
    expect(innermost(["page"], contains)).toBe("page");
    expect(innermost([], contains)).toBeUndefined();
  });
});

describe("剪贴板里的对象", () => {
  it("只认自己的种类，普通文字不当成对象", () => {
    const text = toClip("model.cube", { name: "orders" });
    expect(fromClip(text, "model.cube")).toEqual({ name: "orders" });
    expect(fromClip(text, "flow.node")).toBeNull();
    expect(fromClip("orders", "model.cube")).toBeNull();
    expect(fromClip('{"name":"orders"}', "model.cube")).toBeNull();
  });
});
