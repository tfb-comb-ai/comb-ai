// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SpaceProvider, useSpace } from "@/components/space-provider";
import { LocaleProvider } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api, ApiError } from "./api";
import type { SpaceSummary } from "./contracts.gen";
import { spaceListKey } from "./space-hooks";

const space: SpaceSummary = {
  id: "personal",
  name: "个人空间",
  code: "personal",
  kind: "personal",
  owner_id: "owner",
  tenant_id: "default",
  permissions: [],
  revision: 1,
  archived: false,
};
const queryKey = spaceListKey("default", "user:owner");
let client: QueryClient;
let container: HTMLDivElement;
let root: Root;
const unmountEditor = vi.fn();

function Editor() {
  const { current } = useSpace();
  useEffect(() => unmountEditor, []);
  return createElement("div", null, current?.name ?? "暂无可访问空间");
}

async function render() {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          LocaleProvider,
          null,
          createElement(SpaceProvider, null, createElement(Editor)),
        ),
      ),
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  unmountEditor.mockClear();
  localStorage.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["whoami"], {
    actor_id: "owner",
    actor_type: "user",
    tenant_id: "default",
    role: "admin",
  });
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

it("空间服务失败不会伪装成无权限，重试成功后恢复正常空间", async () => {
  const get = vi
    .spyOn(api, "get")
    .mockRejectedValue(new ApiError("INTERNAL", "服务暂时不可用", 500, null));
  await render();

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    translate("common:settings.spaceLoadError"),
  );
  expect(container.textContent).not.toContain("暂无可访问空间");

  let resolve!: (spaces: SpaceSummary[]) => void;
  get.mockReturnValue(new Promise<SpaceSummary[]>((done) => (resolve = done)));
  await act(async () => container.querySelector("button")!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(container.querySelector('[role="status"]')).not.toBeNull();
  expect(container.textContent).not.toContain("暂无可访问空间");
  await act(async () => resolve([space]));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(container.textContent).toContain("个人空间");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
});

it("已有空间的后台刷新失败保留当前页面，不卸载未保存的编辑器", async () => {
  client.setQueryData(queryKey, [space]);
  vi.spyOn(api, "get").mockRejectedValue(new ApiError("INTERNAL", "服务暂时不可用", 500, null));
  await render();
  await act(async () => client.refetchQueries({ queryKey }));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

  expect(container.textContent).toContain("个人空间");
  expect(unmountEditor).not.toHaveBeenCalled();
});

it("另一个页签换了账号：新账号的空间列表还在取时不卸载页面（编辑器不重建）", async () => {
  client.setQueryData(queryKey, [space]);
  let resolve!: (spaces: SpaceSummary[]) => void;
  vi.spyOn(api, "get").mockReturnValue(new Promise<SpaceSummary[]>((done) => (resolve = done)));
  await render();
  expect(container.textContent).toContain("个人空间");

  await act(async () =>
    client.setQueryData(["whoami"], {
      actor_id: "bob",
      actor_type: "user",
      tenant_id: "tenant-b",
      role: "viewer",
    }),
  );
  await act(async () => new Promise((done) => setTimeout(done, 20)));
  expect(container.querySelector('[role="status"]')).toBeNull();
  expect(unmountEditor).not.toHaveBeenCalled();

  await act(async () => resolve([{ ...space, id: "bob", name: "Bob 的空间", owner_id: "bob" }]));
  await act(async () => new Promise((done) => setTimeout(done, 20)));
  expect(container.textContent).toContain("Bob 的空间");
  expect(unmountEditor).not.toHaveBeenCalled();
});
