// @vitest-environment jsdom

import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SCHEME_KEY, THEME_KEY } from "./appearance";

const stubs = vi.hoisted(() => ({ stop: vi.fn(), watch: vi.fn() }));
vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
  useTheme: () => ({ theme: "system", resolvedTheme: "light", setTheme: vi.fn() }),
}));
vi.mock("@/lib/comb-week", () => ({
  watchCombDay: (cb: (day: number) => void) => {
    stubs.watch(cb);
    return stubs.stop;
  },
}));

import { AppearanceProvider, useAppearance } from "@/components/appearance/provider";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
let appearance: ReturnType<typeof useAppearance>;
function Probe() {
  appearance = useAppearance();
  return null;
}

beforeEach(async () => {
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce"), media: q })) as never;
  localStorage.clear();
  stubs.stop.mockClear();
  stubs.watch.mockClear();

  document.documentElement.dataset.scheme = "week";
  document.documentElement.dataset.theme = "minimal";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(AppearanceProvider, null, createElement(Probe))));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("轮换中改设计风格：方案一起存成 week，下次打开仍轮换", async () => {
  expect(appearance.scheme).toBe("week");
  await act(async () => appearance.setTheme("classic"));
  expect(localStorage.getItem(THEME_KEY)).toBe("classic");
  expect(localStorage.getItem(SCHEME_KEY)).toBe("week");
  expect(document.documentElement.dataset.scheme).toBe("week");
});

it("换天写 data-comb-day；卸载时停掉换天监听", () => {
  expect(stubs.watch).toHaveBeenCalledTimes(1);
  act(() => stubs.watch.mock.calls[0]![0](3));
  expect(document.documentElement.dataset.combDay).toBe("3");
  act(() => root.unmount());
  expect(stubs.stop).toHaveBeenCalledTimes(1);
  root = createRoot(host);
});
