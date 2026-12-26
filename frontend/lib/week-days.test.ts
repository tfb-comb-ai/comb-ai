// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  edition: "community" as string | undefined,
  scheme: "week",
  mode: "light" as "light" | "dark",
  today: 3,
  watch: undefined as undefined | ((day: number) => void),
}));
vi.mock("@/lib/hooks", () => ({
  useLicense: () => ({ data: state.edition ? { edition: state.edition } : undefined }),
}));
vi.mock("@/components/appearance/provider", () => ({
  useAppearance: () => ({ scheme: state.scheme, resolvedMode: state.mode }),
}));
vi.mock("@/i18n/provider", () => ({ useLocale: () => ({ locale: "zh-CN" }) }));
vi.mock("@/i18n/runtime", () => ({
  translate: (key: string) =>
    ({ "host:m_c4aa445b580a": "回到今天", "host:m_8ff81d95dcc4": "恢复我的配色" })[key] ?? key,
}));
vi.mock("@/i18n/host-text", () => ({ translateHostText: (text: string) => text }));
const draw = vi.hoisted(() => vi.fn());
vi.mock("@/lib/comb-week-art", () => ({ drawLight: draw }));
vi.mock("@/lib/comb-week", () => ({
  combDay: () => state.today,
  watchCombDay: (cb: (day: number) => void) => {
    state.watch = cb;
    cb(state.today);
    return () => {};
  },
}));

import { WeekDays } from "@/components/studio/week-days";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let resize: ((entries: { contentRect: { width: number } }[]) => void) | undefined;
globalThis.ResizeObserver = class {
  constructor(cb: typeof resize) {
    resize = cb;
  }
  observe() {}
  disconnect() {}
} as never;

let root: Root;
let host: HTMLDivElement;
const html = document.documentElement;
const cards = () => [...host.querySelectorAll<HTMLButtonElement>("nav button")];
const pressed = () =>
  cards().flatMap((b, j) => (b.getAttribute("aria-pressed") === "true" ? [j + 1] : []));
const current = () =>
  cards().flatMap((b, j) => (b.getAttribute("aria-current") === "date" ? [j + 1] : []));
const back = () => [...host.querySelectorAll("button")].find((b) => !b.closest("nav"));
const render = () => act(() => root.render(createElement(WeekDays)));

function setup(scheme: string) {
  state.scheme = scheme;
  html.dataset.scheme = scheme;
  html.dataset.combDay = String(state.today);
  render();
}

beforeEach(() => {
  Object.assign(state, { edition: "community", mode: "light", today: 3 });
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("企业版、还不知道版本时不显示", () => {
  state.edition = "enterprise";
  setup("week");
  expect(cards()).toHaveLength(0);
  state.edition = undefined;
  render();
  expect(cards()).toHaveLength(0);
});

it("轮换的人：高亮今天；试色只改属性不写存储，「回到今天」恢复", () => {
  const write = vi.spyOn(Storage.prototype, "setItem");
  setup("week");
  expect(cards()).toHaveLength(7);
  expect([pressed(), current()]).toEqual([[3], [3]]);
  expect(back()).toBeUndefined();
  act(() => cards()[4]!.click());
  expect([html.dataset.scheme, html.dataset.combDay]).toEqual(["week", "5"]);
  expect([pressed(), current()]).toEqual([[5], [3]]);
  expect(back()!.textContent).toBe("回到今天");
  expect(write).not.toHaveBeenCalled();
  act(() => back()!.click());
  expect([html.dataset.scheme, html.dataset.combDay]).toEqual(["week", "3"]);
  expect(back()).toBeUndefined();
  write.mockRestore();
});

it("固定某一套的人：进首页不改；高亮固定的那套、今天另有标记；恢复回到固定的那套", () => {
  setup("week-6");
  expect(html.dataset.scheme).toBe("week-6");
  expect([pressed(), current()]).toEqual([[6], [3]]);
  act(() => cards()[1]!.click());
  expect([html.dataset.scheme, html.dataset.combDay]).toEqual(["week", "2"]);
  expect(back()!.textContent).toBe("恢复我的配色");
  act(() => back()!.click());
  expect(html.dataset.scheme).toBe("week-6");
  expect(pressed()).toEqual([6]);
});

it("在用别的方案的人：没有高亮、只有今天的标记；点自己的那天以外都是试色", () => {
  setup("vivid-lime");
  expect([pressed(), current()]).toEqual([[], [3]]);
  act(() => cards()[2]!.click());
  expect(html.dataset.scheme).toBe("week");
  expect(back()!.textContent).toBe("恢复我的配色");
});

it("本地日期变了结束试色", () => {
  setup("vivid-lime");
  act(() => cards()[0]!.click());
  state.today = 4;
  act(() => state.watch!(4));
  expect([html.dataset.scheme, html.dataset.combDay]).toEqual(["vivid-lime", "4"]);
  expect(current()).toEqual([4]);
  expect(back()).toBeUndefined();
});

it("离开首页（卸载）结束试色", () => {
  setup("week-6");
  act(() => cards()[0]!.click());
  act(() => root.unmount());
  expect(html.dataset.scheme).toBe("week-6");
  root = createRoot(host);
});

it("切换明暗不结束试色；再点设置里那一天等于恢复", () => {
  setup("week");
  act(() => cards()[6]!.click());
  state.mode = "dark";
  render();
  expect(html.dataset.combDay).toBe("7");
  expect(back()).toBeDefined();
  act(() => cards()[2]!.click());
  expect([html.dataset.combDay, back()]).toEqual(["3", undefined]);
});

it("点日卡不重画；连续改宽度停下后只画一次，第一次量到宽度立刻画", () => {
  vi.useFakeTimers();
  const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    cb(0);
    return 0;
  });
  setup("week");
  draw.mockClear();
  act(() => resize!([{ contentRect: { width: 1200 } }]));
  expect(draw).toHaveBeenCalledTimes(7);
  draw.mockClear();
  act(() => cards()[4]!.click());
  act(() => back()!.click());
  expect(draw).not.toHaveBeenCalled();
  for (const width of [1180, 1150, 1100, 1050, 1000]) {
    act(() => resize!([{ contentRect: { width } }]));
    act(() => vi.advanceTimersByTime(50));
  }
  expect(draw).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(150));
  expect(draw).toHaveBeenCalledTimes(7);
  draw.mockClear();
  state.mode = "dark";
  render();
  expect(draw).toHaveBeenCalledTimes(7);
  raf.mockRestore();
  vi.useRealTimers();
});

it("点恢复后焦点回到现在高亮的那张，没有高亮就回到今天那张", () => {
  for (const [scheme, expected] of [
    ["week", 3],
    ["week-6", 6],
    ["vivid-lime", 3],
  ] as const) {
    setup(scheme);
    act(() => cards()[0]!.click());
    act(() => back()!.click());
    expect(document.activeElement).toBe(cards()[expected - 1]);
  }
});
