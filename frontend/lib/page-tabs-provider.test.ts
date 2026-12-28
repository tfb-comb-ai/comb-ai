// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepOnlyTabs, readTabState, writeTabState } from "./tab-state";

const stubs = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
  client: {
    invalidateQueries: vi.fn(),
    removeQueries: vi.fn(),
    resetQueries: vi.fn(),
    setQueryData: vi.fn(),
  },
  who: { actor: "actor", space: "current" },
  confirm: vi.fn(),
  switchSpace: vi.fn(),
  dropKept: vi.fn(),
  keepOnlyKept: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/code",
  useSearchParams: () => new URLSearchParams("change=c1"),
  useRouter: () => stubs.router,
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => stubs.client }));
vi.mock("@/i18n/provider", () => ({ useLocale: () => ({ locale: "zh-CN" }) }));
vi.mock("@/lib/confirm", () => ({ confirmDialog: stubs.confirm }));
vi.mock("@/components/keep-alive", () => ({
  dropKept: stubs.dropKept,
  keepOnlyKept: stubs.keepOnlyKept,
  useKeptTabKey: () => null,
}));
vi.mock("@/components/space-provider", () => ({
  useSpace: () => ({
    current: { id: stubs.who.space },
    spaces: [{ id: "personal", kind: "personal", owner_id: "actor" }],
  }),
}));
vi.mock("@/lib/space-hooks", () => ({
  useSpaceIdentity: () => ({
    tenant: "tenant",
    actor: stubs.who.actor,
    me: { data: { actor_id: "actor" } },
  }),
  spaceListKey: () => ["spaces"],
}));
vi.mock("@/lib/space-switch", () => ({
  performSpaceSwitch: stubs.switchSpace,
  planScopeSwitch: () => ({ target: "/" }),
  planLinkSwitch: () => ({ target: "/" }),
}));

import { PageTabsProvider, usePageTabs } from "@/components/page-tabs-provider";

let root: Root;
let container: HTMLDivElement;
let tabs: ReturnType<typeof usePageTabs>;
const codePage = "/code?change=c1";
const other = "/workflows/edit?id=other";
function Probe() {
  tabs = usePageTabs();
  return null;
}
beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(stubs.who, { actor: "actor", space: "current" });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stubs.confirm.mockResolvedValue(false);
  keepOnlyTabs([]);
  sessionStorage.clear();
  sessionStorage.setItem(
    "shuzi.page-tabs:tenant/actor/current",
    JSON.stringify([
      { path: "/", label: "Home" },
      { path: codePage, label: "Code" },
      { path: other, label: "Other" },
    ]),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(PageTabsProvider, null, createElement(Probe))));
  writeTabState("/code", "page.unsaved", true);
  writeTabState("/code", "draft", "unsaved code");
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  keepOnlyTabs([]);
});

it.each([
  ["close", () => tabs.close(codePage)],
  ["refresh", () => tabs.refresh(codePage)],
  ["close all", () => tabs.closeAll()],
  ["close others", () => tabs.closeOthers(other)],
  ["close left", () => tabs.closeToTheLeft(other)],
  ["close right", () => tabs.closeToTheRight("/")],
  ["switch space", () => tabs.switchSpace("next")],
] as const)(
  "%s checks the shared resource identity before discarding drafts",
  async (_name, action) => {
    await act(async () => action());
    expect(stubs.confirm).toHaveBeenCalledOnce();
    expect(readTabState("/code", "draft")).toBe("unsaved code");
    expect(stubs.switchSpace).not.toHaveBeenCalled();
  },
);

it("retaining the change tab while closing others retains its resource buffers", async () => {
  writeTabState(other, "draft", "other");
  await act(async () => tabs.closeOthers(codePage));
  expect(stubs.confirm).not.toHaveBeenCalled();
  expect(readTabState("/code", "draft")).toBe("unsaved code");
  expect(readTabState(other, "draft")).toBeUndefined();
});

it.each(["close", "refresh"] as const)(
  "confirmed %s clears the shared resource bucket",
  async (operation) => {
    stubs.confirm.mockResolvedValue(true);
    await act(async () => tabs[operation](codePage));
    expect(stubs.confirm).toHaveBeenCalledOnce();
    expect(readTabState("/code", "draft")).toBeUndefined();
    expect(stubs.dropKept).toHaveBeenCalledWith("/code");
  },
);

it("browser unload sees drafts while the change URL is active", () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

it("a page that names its tab on mount does not wipe the restored tabs", async () => {
  await act(async () => root.unmount());
  const { usePageTabTitle } = await import("@/components/page-tabs-provider");
  function Titled() {
    usePageTabTitle("代码");
    return createElement(Probe);
  }
  root = createRoot(container);
  await act(async () => root.render(createElement(PageTabsProvider, null, createElement(Titled))));
  expect(tabs.tabs.map((tab) => tab.path)).toEqual(["/", codePage, other]);
  const saved = JSON.parse(sessionStorage.getItem("shuzi.page-tabs:tenant/actor/current")!) as {
    path: string;
  }[];
  expect(saved.map((tab) => tab.path)).toEqual(["/", codePage, other]);
});

it("deleting the current space confirms resource drafts under the change URL", async () => {
  const request = vi.fn();
  let deleted: boolean | undefined;
  await act(async () => {
    deleted = await tabs.deleteSpace("current", request);
  });
  expect(deleted).toBe(false);
  expect(stubs.confirm).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  expect(readTabState("/code", "draft")).toBe("unsaved code");
});

it("删除当前空间期间当前空间先换了：清掉的是被删的那组，不是换过去的那组", async () => {
  stubs.confirm.mockResolvedValue(true);
  const next = "shuzi.page-tabs:tenant/actor/next";
  sessionStorage.setItem(next, JSON.stringify([{ path: "/sql", label: "SQL" }]));
  let finish!: () => void;
  const request = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = tabs.deleteSpace("current", request);
  });
  expect(request).toHaveBeenCalledOnce();

  stubs.who.space = "next";
  await act(async () => root.render(createElement(PageTabsProvider, null, createElement(Probe))));
  await act(async () => {
    finish();
    await pending;
  });
  expect(sessionStorage.getItem("shuzi.page-tabs:tenant/actor/current")).toBeNull();
  expect(sessionStorage.getItem(next)).not.toBeNull();
});

describe("页面开着的时候换了人或空间", () => {
  const rerender = () =>
    act(async () => root.render(createElement(PageTabsProvider, null, createElement(Probe))));
  const bobs = "shuzi.page-tabs:tenant/bob/current";

  it("换了人登录：换成他自己的页签，上一个人的页签、内容、缓存都不留", async () => {
    writeTabState("/code", "page.unsaved", false);
    sessionStorage.setItem(bobs, JSON.stringify([{ path: "/sql", label: "Bob" }]));
    const token = tabs.refreshToken;
    stubs.who.actor = "bob";
    await rerender();
    expect(tabs.tabs.map((tab) => tab.path)).toEqual(["/", "/sql", codePage]);
    expect(tabs.tabs.at(-1)!.label).not.toBe("Code");
    expect(readTabState("/code", "draft")).toBeUndefined();
    expect(stubs.keepOnlyKept).toHaveBeenLastCalledWith([]);
    expect(stubs.client.resetQueries).toHaveBeenCalled();
    expect(tabs.refreshToken).toBeGreaterThan(token);
    const mine = JSON.parse(
      sessionStorage.getItem("shuzi.page-tabs:tenant/actor/current")!,
    ) as unknown[];
    expect(mine).toHaveLength(3);
  });

  it("眼前这一页正在编辑：不重建，别的照样换掉", async () => {
    writeTabState(other, "draft", "other");
    const token = tabs.refreshToken;
    stubs.who.actor = "bob";
    await rerender();
    expect(tabs.tabs.map((tab) => tab.path)).toEqual(["/", codePage]);
    expect(readTabState("/code", "draft")).toBe("unsaved code");
    expect(readTabState(other, "draft")).toBeUndefined();
    expect(tabs.refreshToken).toBe(token);
    expect(stubs.client.resetQueries).not.toHaveBeenCalled();
  });

  it("同一个标签页里重新登录成别人：上一个人的草稿在页面渲染之前就没了", async () => {
    await act(async () => root.unmount());
    expect(readTabState("/code", "draft")).toBe("unsaved code");
    stubs.who.actor = "bob";
    root = createRoot(container);
    await rerender();
    expect(readTabState("/code", "draft")).toBeUndefined();
    expect(stubs.keepOnlyKept).toHaveBeenCalledWith([]);
  });
});
