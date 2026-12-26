// @vitest-environment jsdom


import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SCHEME_KEY, THEME_KEY } from "./appearance";

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
  useTheme: () => ({ theme: "system", resolvedTheme: "light", setTheme: vi.fn() }),
}));
vi.mock("@/lib/comb-week", () => ({ combDay: () => 3, watchCombDay: () => () => {} }));
vi.mock("@/lib/comb-week-art", () => ({ drawLight: vi.fn() }));
vi.mock("@/lib/hooks", () => ({ useLicense: () => ({ data: { edition: "community" } }) }));
vi.mock("@/i18n/provider", () => ({ useLocale: () => ({ locale: "zh-CN" }) }));

import { AppearanceProvider, useAppearance } from "@/components/appearance/provider";
import { WeekDays } from "@/components/studio/week-days";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
} as never;
let root: Root;
let host: HTMLDivElement;
let appearance: ReturnType<typeof useAppearance>;
function Probe() {
  appearance = useAppearance();
  return null;
}
const html = document.documentElement;
const card = (day: number) => host.querySelectorAll<HTMLButtonElement>("nav button")[day - 1]!;

async function mount(stored: string | null, scheme: string) {
  if (stored) localStorage.setItem(SCHEME_KEY, stored);
  html.dataset.scheme = scheme;
  html.dataset.theme = "minimal";
  html.dataset.combDay = "3";
  await act(async () =>
    root.render(
      createElement(
        AppearanceProvider,
        null,
        createElement(Fragment, null, createElement(Probe), createElement(WeekDays)),
      ),
    ),
  );
}

beforeEach(() => {
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce"), media: q })) as never;
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("轮换中试色时改风格：存下的方案是 week，不是试色的那天", async () => {
  await mount(null, "week");
  act(() => card(5).click());
  expect(html.dataset.combDay).toBe("5");
  await act(async () => appearance.setTheme("classic"));
  expect(localStorage.getItem(THEME_KEY)).toBe("classic");
  expect(localStorage.getItem(SCHEME_KEY)).toBe("week");
});

it("固定 week-6 的人试色时改风格：存下的仍是 week-6，恢复后界面回到 week-6", async () => {
  await mount("week-6", "week-6");
  act(() => card(2).click());
  expect(html.dataset.scheme).toBe("week");
  await act(async () => appearance.setTheme("classic"));
  expect(localStorage.getItem(SCHEME_KEY)).toBe("week-6");
  act(() => [...host.querySelectorAll("button")].find((b) => !b.closest("nav"))!.click());
  expect([html.dataset.scheme, html.dataset.theme]).toEqual(["week-6", "classic"]);
});
