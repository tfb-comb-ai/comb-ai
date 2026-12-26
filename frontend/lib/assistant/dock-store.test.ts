import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_WIDTH,
  MAX_WIDTH,
  MIN_WIDTH,
  clampWidth,
  dock,
  getDockState,
  parseDock,
} from "./dock-store";

describe("停靠面板的宽度", () => {
  it("限制在最小和最大之间，不是数字就用默认值", () => {
    expect(clampWidth(100)).toBe(MIN_WIDTH);
    expect(clampWidth(5000)).toBe(MAX_WIDTH);
    expect(clampWidth(480)).toBe(480);
    expect(clampWidth(Number.NaN)).toBe(DEFAULT_WIDTH);
  });
  it("读回存储的内容：坏数据当没存过", () => {
    expect(parseDock('{"open":true,"width":500}')).toEqual({ open: true, width: 500 });
    expect(parseDock('{"open":"yes","width":"wide"}')).toEqual({
      open: false,
      width: DEFAULT_WIDTH,
    });
    expect(parseDock("not json")).toEqual({ open: false, width: DEFAULT_WIDTH });
    expect(parseDock(null)).toEqual({ open: false, width: DEFAULT_WIDTH });
  });
});

describe("问 AI：打开面板并放一份待处理的请求", () => {
  const item = { kind: "chart", id: "c1", label: "营收", query: { model_id: "m" } };
  afterEach(() => {
    dock.clearAsk();
    dock.setOpen(false);
    vi.unstubAllGlobals();
  });

  it("面板打开，请求带着上下文和快捷问题；取走后没有", () => {
    dock.setOpen(false);
    dock.ask({ item, suggestions: ["总结这张图"] });
    const state = getDockState();
    expect(state.open).toBe(true);
    expect(state.ask).toMatchObject({ item, suggestions: ["总结这张图"] });
    dock.clearAsk();
    expect(getDockState().ask).toBeNull();
  });

  it("同一张图连点两次是两次请求（编号不同）：每次都新开一个对话", () => {
    dock.ask({ item, suggestions: [] });
    const first = getDockState().ask!.nonce;
    dock.ask({ item, suggestions: [] });
    expect(getDockState().ask!.nonce).not.toBe(first);
  });

  it("待处理的请求不写进 localStorage（刷新后不会再弹一次）", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    dock.ask({ item, suggestions: ["a"] });
    const saved = JSON.parse(store.get("shuzi.assistant.dock") ?? "{}");
    expect(Object.keys(saved).sort()).toEqual(["open", "width"]);
  });
});
