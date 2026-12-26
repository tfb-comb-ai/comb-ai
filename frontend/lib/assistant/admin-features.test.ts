// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LastEvalHint } from "@/components/assistant-settings/last-eval-hint";
import { UsageTab } from "@/components/assistant-settings/usage-tab";
import { LocaleProvider } from "@/i18n/provider";
import { api } from "@/lib/api";

const RUN = {
  id: "r1",
  status: "done",
  passed: 7,
  total: 9,
  prompt_version: "builtin-9",
  started_at: "2026-01-01T00:00:00Z",
};
const STAT = { tool: "cube_query", calls: 3, failures: 1, classes: {} };

const COMMUNITY = { edition: "community", state: "community", features: [] };
const UNLICENSED = { edition: "enterprise", state: "valid", features: ["perf"] };
const LICENSED = { edition: "enterprise", state: "valid", features: ["assistant_admin"] };

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;


async function render(component: FunctionComponent, license: object) {
  const get = vi.spyOn(api, "get").mockImplementation((path: string) => {
    if (path === "/license") return Promise.resolve(license) as never;
    if (path.startsWith("/assistant/admin/eval-runs")) return Promise.resolve([RUN]) as never;
    if (path.startsWith("/assistant/admin/tool-stats")) return Promise.resolve([STAT]) as never;
    return new Promise(() => undefined);
  });
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(LocaleProvider, null, createElement(component)),
      ),
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const paths = get.mock.calls.map(([path]) => path);
  expect(paths).toContain("/license");
  return paths.filter((path) => path.startsWith("/assistant/admin/"));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each([
  ["上次评测的提示", LastEvalHint, "last-eval-hint", "/assistant/admin/eval-runs", "builtin-9"],
  ["用量页的工具统计", UsageTab, "tool-stats", "/assistant/admin/tool-stats", "33.3%"],
])("%s：接口是商业功能 assistant_admin", (_name, component, slot, path, text) => {
  it.each([
    ["社区版", COMMUNITY],
    ["激活码不含这个功能", UNLICENSED],
  ])("%s：不发请求也不显示", async (_case, license) => {
    expect(await render(component, license)).toEqual([]);
    expect(container.querySelector(`[data-slot="${slot}"]`)).toBeNull();
  });

  it("有授权：照常取、照常显示", async () => {
    await render(component, LICENSED);

    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(container.querySelector(`[data-slot="${slot}"]`)?.textContent).toContain(text);
    });
    const asked = vi.mocked(api.get).mock.calls.map(([p]) => p);
    expect(asked.some((p) => p.startsWith(path))).toBe(true);
  });
});
