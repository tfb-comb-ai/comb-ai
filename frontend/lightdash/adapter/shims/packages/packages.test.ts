import { describe, expect, it } from "vitest";
import * as rudder from "./rudder-sdk-js";
import { captureException, startSpan, spanToTraceHeader } from "./sentry-react";
import { createWorkerFactory } from "./react-web-worker";
import { ReactQueryDevtools } from "./react-query-devtools";

describe("Sentry 替身", () => {
  it("startSpan 照常执行回调并返回其结果，不发任何数据", () => {
    expect(startSpan({ name: "x" }, () => 42)).toBe(42);
    expect(spanToTraceHeader({})).toBe("");
    expect(captureException(new Error("e"))).toBe("");
  });
});

describe("Rudder 替身", () => {
  it("ready 立即回调，其余都是空操作", () => {
    let called = false;
    rudder.ready(() => {
      called = true;
    });
    expect(called).toBe(true);
    expect(rudder.track("e")).toBeUndefined();
    expect(rudder.load("key", "url")).toBeUndefined();
  });
});

describe("react-query devtools 替身", () => {
  it("渲染为空——它内部依赖的 react-query 在本工程会解析到宿主 v5", () => {
    expect(ReactQueryDevtools()).toBeNull();
  });
});

describe("web worker 替身", () => {
  it("在主线程调用模块导出的函数，返回 Promise", async () => {
    const factory = createWorkerFactory(async () => ({ double: (x: number) => x * 2 }));
    const worker = factory();
    await expect(worker.double(21)).resolves.toBe(42);
  });
  it("模块没有这个导出时明确报错", async () => {
    const worker = createWorkerFactory(async () => ({}) as Record<string, never>)() as unknown as {
      missing: () => Promise<unknown>;
    };
    await expect(worker.missing()).rejects.toThrow(/missing/);
  });
});
