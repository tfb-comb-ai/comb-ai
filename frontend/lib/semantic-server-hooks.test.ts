// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClusterOverview, RollingJobOut } from "./contracts.gen";
import { useCluster, useUpgrade } from "./semantic-server-hooks";

const { put, get } = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn() }));
vi.mock("./api", () => ({ api: { put, get } }));

let root: Root | undefined;
let client: QueryClient | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  client?.clear();
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const job: RollingJobOut = {
  id: "upgrade-job",
  kind: "upgrade",
  target_version: "1.7.50",
  instances: ["local:cube"],
  position: 0,
  step: "waiting_pipeline",
  status: "running",
  error: "",
  created_by: "admin",
  created_at: "2026-10-12T00:00:00Z",
  updated_at: "2026-10-12T00:00:00Z",
};

async function upgrade(watchCluster = false) {
  function WatchCluster() {
    useCluster();
    return null;
  }
  function Trigger() {
    const mutation = useUpgrade();
    return createElement(
      "div",
      null,
      watchCluster ? createElement(WatchCluster) : null,
      createElement("button", { onClick: () => mutation.mutate("1.7.50") }, "Upgrade"),
    );
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  put.mockResolvedValue(job);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client: client! }, createElement(Trigger)));
  });
  await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
  await vi.waitFor(() =>
    expect(put).toHaveBeenCalledWith("/admin/semantic-server/target-version", {
      version: "1.7.50",
      deploy: true,
    }),
  );
}

describe("升级请求返回后的集群反馈", () => {
  it("立即显示服务端返回的任务，保留尚未完成升级的版本和实例状态", async () => {
    client = new QueryClient();
    const existing: ClusterOverview = {
      id: "default",
      name: "Default",
      target_version: "1.7.8",
      version_mismatch: false,
      nodes: [],
      job: null,
      public_api_url: "https://platform.example/api/v1",
    };
    client.setQueryData(["semantic-server-cluster"], existing);
    await upgrade();
    await vi.waitFor(() =>
      expect(client!.getQueryData(["semantic-server-cluster"])).toEqual({ ...existing, job }),
    );
  });

  it("集群尚未加载时不写入只有任务的不完整缓存", async () => {
    client = new QueryClient();
    await upgrade();
    expect(client.getQueryData(["semantic-server-cluster"])).toBeUndefined();
  });

  it("取消升级之前的状态请求，延迟返回的旧状态不能覆盖刚收到的任务", async () => {
    client = new QueryClient();
    const existing: ClusterOverview = {
      id: "default",
      name: "Default",
      target_version: "1.7.8",
      version_mismatch: false,
      nodes: [],
      job: null,
      public_api_url: "",
    };
    client.setQueryData(["semantic-server-cluster"], existing);
    let oldSignal: AbortSignal | undefined;
    let oldResponse: ((data: ClusterOverview) => void) | undefined;
    get
      .mockImplementationOnce((_path: string, signal: AbortSignal) => {
        oldSignal = signal;
        return new Promise<ClusterOverview>((resolve) => {
          oldResponse = resolve;
        });
      })
      .mockImplementation(() => new Promise(() => {}));
    await upgrade(true);
    await vi.waitFor(() => expect(oldSignal?.aborted).toBe(true));
    await act(async () => oldResponse!(existing));
    expect(client.getQueryData<ClusterOverview>(["semantic-server-cluster"])?.job).toEqual(job);
  });
});
