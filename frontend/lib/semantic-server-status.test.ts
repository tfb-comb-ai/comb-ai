// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SemanticServerPage from "@/components/semantic-server/semantic-server-page";
import { setRuntimeLocale, translate } from "@/i18n/runtime";
import type { SemanticServerStatus } from "./contracts.gen";

vi.mock("@/i18n/provider", () => ({ useLocale: () => ({ locale: "en" }) }));
vi.mock("@/components/semantic-server/cluster-panel", () => ({ ClusterPanel: () => null }));
vi.mock("@/components/system-status/status-panels", () => ({
  EngineLogPanel: () => null,
  QueryLogPanel: () => null,
  RetentionPanel: () => null,
  UsagePanel: () => null,
}));
vi.mock("@/components/semantic-server/param-form", () => ({
  ParamForm: ({ onChange }: { onChange: (group: string, key: string, value: string) => void }) =>
    createElement(
      "button",
      { onClick: () => onChange("cube", "CUBEJS_CONCURRENCY", "9") },
      "Modify concurrency",
    ),
  InactiveParams: () => null,
}));
vi.mock("./semantic-server-hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./semantic-server-hooks")>()),
  useSemanticServerSettings: () => ({ data: { version: "1.7.8", values: {}, catalog: [] } }),
  useSaveSemanticServer: () => ({ mutate: vi.fn(), isPending: false }),
  useRestartSemanticServer: () => ({ mutate: vi.fn(), isPending: false }),
  useCluster: () => ({ data: { nodes: [] } }),
}));

let root: Root | undefined;
let client: QueryClient;
const t = (key: string) => translate(`common:semanticServer.${key}`);
const status = (online: boolean): SemanticServerStatus => ({
  services: ["cube", "cube-refresh-worker", "cubestore", "cube-agent"].map((service) => ({
    service,
    online,
    generation: 0,
    reported_at: new Date().toISOString(),
  })),
});
const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { "Content-Type": "application/json" },
  });
const failure = () =>
  json({ error: { code: "INTERNAL", message: "Status upstream unavailable" } }, 503);
const restartButtons = () =>
  [...document.querySelectorAll<HTMLButtonElement>("[data-service] button, button")].filter(
    (button) =>
      button.textContent?.trim() === t("restart") || button.textContent?.trim() === t("restartAll"),
  );

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await setRuntimeLocale("en");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  await setRuntimeLocale("zh-CN");
});
async function mount(cached?: SemanticServerStatus) {
  if (cached) client.setQueryData(["semantic-server-status"], cached);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client }, createElement(SemanticServerPage)));
  });
}
async function settle(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    check();
  });
}

describe("语义服务器状态请求不会被当成服务离线", () => {
  it("首次请求未完成时显示检查中，不显示离线或离线按钮提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    await mount();
    expect(document.body.textContent).toContain("Checking service status");
    expect(document.body.textContent).not.toContain(t("offline"));
    for (const button of restartButtons()) {
      expect(button.disabled).toBe(true);
      expect(button.title).not.toBe(t("agentOffline"));
    }
  });

  it("首次读取失败显示具体错误，重试成功后恢复真实在线状态和重启操作", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(failure())
      .mockResolvedValueOnce(json(status(true)));
    vi.stubGlobal("fetch", fetcher);
    await mount();
    await settle(() => expect(document.body.textContent).toContain("Status upstream unavailable"));
    expect(document.body.textContent).not.toContain(t("agentOffline"));
    const retry = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "Retry status check",
    );
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    await settle(() => {
      expect(document.body.textContent).not.toContain("Status upstream unavailable");
      expect(restartButtons().length).toBe(4);
      expect(restartButtons().every((button) => !button.disabled)).toBe(true);
    });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/admin/semantic-server/status",
      "/api/v1/admin/semantic-server/status",
    ]);
  });

  it.each([false, true])(
    "已有 online=%s 的缓存后读取失败，显示未知和错误而不沿用缓存判定",
    async (online) => {
      vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(failure()));
      await mount(status(online));
      await settle(() =>
        expect(document.body.textContent).toContain("Status upstream unavailable"),
      );
      expect(document.body.textContent).not.toContain(t("agentOffline"));
      for (const card of document.querySelectorAll("[data-service]")) {
        expect(card.textContent).toContain(t("unknown"));
        expect(card.textContent).not.toContain(t("offline"));
        expect(card.textContent).not.toContain(t("online"));
      }
      for (const button of restartButtons()) {
        expect(button.disabled).toBe(true);
        expect(button.title).toBe("Could not read service status");
      }
    },
  );

  it("成功回包且代理 offline 时才显示真实离线提示并禁用重启", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(json(status(false))));
    await mount();
    await settle(() => expect(document.body.textContent).toContain(t("agentOffline")));
    expect(document.querySelector('[data-service="cube-agent"]')?.textContent).toContain(
      t("offline"),
    );
    expect(document.body.textContent).not.toContain("Could not read service status");
    expect(restartButtons().every((button) => button.disabled)).toBe(true);
  });

  it("参数页仍展示状态读取错误，保存并重启禁用理由不会假称代理离线", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(failure()));
    await mount();
    await settle(() =>
      expect(client.getQueryState(["semantic-server-status"])?.status).toBe("error"),
    );
    const parameters = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (tab) => tab.textContent === t("tab.params"),
    )!;
    await act(async () =>
      parameters.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })),
    );
    const modify = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Modify concurrency",
    );
    expect(modify).toBeDefined();
    await act(async () => modify!.click());
    expect(document.body.textContent).toContain("Status upstream unavailable");
    const restart = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes(t("saveAndRestart")),
    )!;
    expect(restart.disabled).toBe(true);
    expect(restart.title).toBe("Could not read service status");
    expect(document.body.textContent).not.toContain(t("agentOffline"));
  });
});
