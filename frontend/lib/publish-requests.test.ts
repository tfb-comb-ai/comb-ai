import { afterEach, describe, expect, it, vi } from "vitest";

import type { CodePreflight, CodePublishOutcome, CodePublishRequestItem } from "./contracts.gen";
import { readSeenAt, reviewState, unseenResults, writeSeenAt } from "./publish-requests";

const outcome = (id: string, mergedAt: string): CodePublishOutcome => ({
  id,
  title: `标题 ${id}`,
  merged_by: "u",
  merged_by_name: "王五",
  merged_at: mergedAt,
});

const NOW = Date.parse("2026-10-22T12:00:00Z");

describe("unseenResults：哪些结果还没提示过", () => {
  const a = outcome("a", "2026-10-22T10:00:00Z");
  const b = outcome("b", "2026-10-22T11:00:00Z");
  const old = outcome("old", "2026-10-20T10:00:00Z");

  it("只要晚于上次已读时间的，按时间倒序", () => {
    expect(unseenResults([a, b, old], "2026-10-22T10:30:00Z", NOW).map((r) => r.id)).toEqual(["b"]);
    expect(unseenResults([a, b], "2026-10-22T09:00:00Z", NOW).map((r) => r.id)).toEqual(["b", "a"]);
  });
  it("没有已读记录时只提示最近 24 小时内的，旧的不翻出来吓人", () => {
    expect(unseenResults([a, b, old], null, NOW).map((r) => r.id)).toEqual(["b", "a"]);
  });
  it("已读时间坏了（读到乱码）按没有记录处理", () => {
    expect(unseenResults([a, old], "不是时间", NOW).map((r) => r.id)).toEqual(["a"]);
  });
  it("没有结果就是空", () => {
    expect(unseenResults([], null, NOW)).toEqual([]);
  });
});

describe("已读时间存在浏览器里，取不到就当没读过", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("写了能读回来，按空间分开", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    writeSeenAt("s1", "2026-10-22T10:00:00Z");
    expect(readSeenAt("s1")).toBe("2026-10-22T10:00:00Z");
    expect(readSeenAt("s2")).toBeNull();
  });
  it("localStorage 抛异常（隐私模式、被禁用）：读返回 null、写不报错", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    expect(readSeenAt("s1")).toBeNull();
    expect(() => writeSeenAt("s1", "2026-10-22T10:00:00Z")).not.toThrow();
  });
});

describe("reviewState：审批人能不能点“批准并发布”", () => {
  const item = (over: Partial<CodePublishRequestItem> = {}): CodePublishRequestItem => ({
    id: "c1",
    title: "调整收入口径",
    created_by: "u1",
    created_by_name: "张三",
    updated_at: "2026-10-22T10:00:00Z",
    changed: 1,
    stale_work: 0,
    my_review: "none",
    ...over,
  });
  const preflight = (over: Partial<CodePreflight> = {}): CodePreflight => ({
    changes: [],
    affected: [],
    blockers: [],
    warnings: [],
    approval: "needed",
    ...over,
  });
  const blocker = (kind: "empty" | "conflict" | "error" | "needs_admin") => ({
    kind,
    message: "m",
    paths: [],
  });

  it("申请之后申请人又改了内容：不能批准，要申请人重新申请", () => {
    expect(reviewState(item({ stale_work: 2 }), preflight())).toEqual({
      canApprove: false,
      reason: "stale_work",
    });
  });
  it("预检有任何阻断项（含需要平台管理员）：不能批准", () => {
    for (const kind of ["empty", "conflict", "error", "needs_admin"] as const)
      expect(reviewState(item(), preflight({ blockers: [blocker(kind)] }))).toEqual({
        canApprove: false,
        reason: "blocked",
      });
  });
  it("什么都没有：可以批准", () => {
    expect(reviewState(item(), preflight())).toEqual({ canApprove: true, reason: null });
  });
  it("预检没取到：不挡人，服务端批准时还会再拦", () => {
    expect(reviewState(item(), undefined)).toEqual({ canApprove: true, reason: null });
  });
  it("两个原因同时有：先说申请人改过内容（那是要先解决的）", () => {
    expect(
      reviewState(item({ stale_work: 1 }), preflight({ blockers: [blocker("error")] })),
    ).toEqual({ canApprove: false, reason: "stale_work" });
  });
});
