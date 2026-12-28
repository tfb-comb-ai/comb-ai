// @vitest-environment jsdom

import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { QueryClient as OldClient, QueryObserver as OldObserver } from "@tanstack/react-query-v4";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { pinActiveQueries } from "./pin-queries";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const HOUR = 3_600_000;
const v5 = () => {
  const client = new QueryClient();
  return {
    client,
    watch: (
      queryFn: (c: { signal?: AbortSignal }) => Promise<string>,
      key = "a",
      extra: object = {},
    ) => new QueryObserver(client, { queryKey: [key], queryFn, ...extra }).subscribe(() => {}),
    pin: () =>
      pinActiveQueries(client, (options) => new QueryObserver(client, options).subscribe(() => {})),
    read: (key = "a") => client.getQueryData([key]),
  };
};
const v4 = () => {
  const client = new OldClient();
  return {
    client,
    watch: (
      queryFn: (c: { signal?: AbortSignal }) => Promise<string>,
      key = "a",
      extra: object = {},
    ) => new OldObserver(client, { queryKey: [key], queryFn, ...extra }).subscribe(() => {}),
    pin: () =>
      pinActiveQueries(client, (options) => new OldObserver(client, options).subscribe(() => {})),
    read: (key = "a") => client.getQueryData([key]),
  };
};

for (const [name, setup] of [
  ["宿主 v5", v5],
  ["报表层 v4", v4],
] as const) {
  it(`${name}：隐藏一小时缓存还在、没有多发请求；解除之后照常回收`, async () => {
    const { watch, pin, read } = setup();
    const fetcher = vi.fn(async () => "数");
    const leave = watch(fetcher);
    await vi.advanceTimersByTimeAsync(10);
    const release = pin();
    leave();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(read()).toBe("数");
    expect(fetcher).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(read()).toBeUndefined();
  });

  it(`${name}：没取完就切走，接着取完，不取消`, async () => {
    const { watch, pin, read } = setup();
    const leave = watch(
      ({ signal }) =>
        new Promise((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("取消了")));
          setTimeout(() => resolve("数"), 1000);
        }),
    );
    await vi.advanceTimersByTimeAsync(10);
    pin();
    leave();
    await vi.advanceTimersByTimeAsync(2000);
    expect(read()).toBe("数");
  });

  it(`${name}：别的隐藏页签留住的，不会又被这一页留一遍`, async () => {
    const { watch, pin, read } = setup();
    const leaveA = watch(async () => "甲", "a");
    await vi.advanceTimersByTimeAsync(10);
    const releaseA = pin();
    leaveA();
    const leaveB = watch(async () => "乙", "b");
    await vi.advanceTimersByTimeAsync(10);
    pin();
    leaveB();
    releaseA();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(read("a")).toBeUndefined();
    expect(read("b")).toBe("乙");
  });

  it(`${name}：换人登录清掉没在用的查询时，隐藏页签留住的也清掉，解除时不会回来`, async () => {
    const { client, watch, pin, read } = setup();
    const leave = watch(async () => "上一个人的");
    await vi.advanceTimersByTimeAsync(10);
    const release = pin();
    leave();
    client.removeQueries({ type: "inactive" });
    expect(read()).toBeUndefined();
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(read()).toBeUndefined();
  });

  it(`${name}：留住时不改原查询的选项（不重试、meta 都还在）`, async () => {
    const { client, watch, pin } = setup();
    const fetcher = vi.fn(
      () => new Promise<string>((_, reject) => setTimeout(() => reject(new Error("坏了")), 100)),
    );
    const onError = vi.fn();
    const leave = watch(fetcher, "a", { retry: false, meta: { quiet: true }, onError });
    await vi.advanceTimersByTimeAsync(10);
    pin();
    leave();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(client.getQueryCache().getAll()[0]?.meta).toEqual({ quiet: true });
    expect(onError).not.toHaveBeenCalled();
  });
}
