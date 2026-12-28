// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const pass = ({ children }: { children?: ReactNode }) => children;
vi.mock("@/i18n/provider", () => ({ useLocale: () => ({ locale: "zh-CN" }) }));
vi.mock("@/i18n/runtime", () => ({ translate: (key: string) => key }));
vi.mock("@/components/page-opening-provider", () => ({ usePageOpening: () => ({ mode: "tab" }) }));
vi.mock("@/components/space-provider", () => ({ useSpace: () => ({ current: { id: "sales" } }) }));
vi.mock("@/hooks/use-reduced-motion", () => ({ usePrefersReducedMotion: () => true }));
vi.mock("@/components/page-breadcrumbs", () => ({ PageBreadcrumbs: () => null }));
vi.mock("@/components/marquee-text", () => ({ MarqueeText: pass }));
vi.mock("@/components/ui/context-menu", () => ({
  ContextMenu: pass,
  ContextMenuTrigger: pass,
  ContextMenuContent: pass,
  ContextMenuSeparator: () => null,
  ContextMenuItem: ({ children, onSelect }: { children?: ReactNode; onSelect?: () => void }) =>
    createElement("button", { "data-menu": "", onClick: onSelect }, children),
}));
vi.mock("@/components/page-tabs-provider", () => ({
  usePageTabs: () => ({
    tabs: [
      { path: "/", label: "首页" },
      { path: "/reports?file=a", label: "报表" },
    ],
    activePath: "/",
    close: vi.fn(),
    closeAll: vi.fn(),
    closeOthers: vi.fn(),
    closeToTheLeft: vi.fn(),
    closeToTheRight: vi.fn(),
    reorder: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const { PageTabs } = await import("@/components/page-tabs");

it("右键“在新的浏览器标签页打开”：带上当前空间", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.scrollIntoView = () => {};
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(PageTabs)));
  const items = [...container.querySelectorAll<HTMLButtonElement>("[data-menu]")].filter((button) =>
    button.textContent?.includes("host:m_79c5e0bab4eb"),
  );
  expect(items.length).toBeGreaterThan(0);
  await act(async () => items.forEach((item) => item.click()));
  expect(open).toHaveBeenCalledWith("/reports?file=a&space=sales", "_blank", "noopener,noreferrer");
  await act(async () => root.unmount());
});
