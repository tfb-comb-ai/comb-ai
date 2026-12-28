// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { KeptActivity } from "@/components/kept-activity";

const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));

it("隐藏过了缓存回收时间再显示：不回到加载中、不重新取；隐藏着被关掉不留缓存", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: 20, staleTime: Infinity } },
  });
  const fetcher = vi.fn(async () => "数");
  const seen: string[] = [];
  function Page() {
    const text = useQuery({ queryKey: ["page"], queryFn: fetcher }).data ?? "加载中";
    seen.push(text);
    return text;
  }
  const root = createRoot(document.createElement("div"));
  const show = (visible: boolean) =>
    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(KeptActivity, { visible, children: createElement(Page) }),
        ),
      ),
    );
  await show(true);
  await pause(10);
  expect(seen.at(-1)).toBe("数");
  await show(false);
  await pause(100);
  seen.length = 0;
  await show(true);
  await pause(10);
  expect(seen).not.toContain("加载中");
  expect(fetcher).toHaveBeenCalledTimes(1);

  await show(false);
  await act(() => root.unmount());
  await pause(100);
  expect(client.getQueryCache().getAll()).toEqual([]);
  vi.unstubAllGlobals();
});
