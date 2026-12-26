// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dismissPublication, settlePublication, watchPublication } from "./publish-watch";

const read = () => JSON.parse(localStorage.getItem("shuzi.publishing.v1") ?? "[]");
const item = {
  spaceId: "s",
  changeId: "c1",
  title: "销售数据集",
  href: "/admin/collections/edit?id=sales",
};

describe("发布后台盯着（关掉发布对话框也接着盯）", () => {
  beforeEach(() => localStorage.clear());

  it("上线了就不再记；失败了记下原因，留着给「我的任务」", () => {
    watchPublication(item);
    watchPublication({ ...item, changeId: "c2", title: "模型" });
    expect(read().map((x: { changeId: string }) => x.changeId)).toEqual(["c1", "c2"]);
    settlePublication("c1");
    settlePublication("c2", "编译失败：表 orders 的 SQL 跑不通");
    expect(read()).toEqual([
      expect.objectContaining({ changeId: "c2", failed: "编译失败：表 orders 的 SQL 跑不通" }),
    ]);
    dismissPublication("c2");
    expect(read()).toEqual([]);
  });

  afterEach(() => vi.useRealTimers());

  it("失败记的是失败的时间：发布之后打开过「我的任务」，失败了照样标红点", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    watchPublication(item);
    vi.setSystemTime(1_060_000);
    settlePublication("c1", "构建失败");
    expect(read()[0].at).toBe(1_060_000);
  });

  it("同一次发布重复登记只留一条；一天以前的不再提", () => {
    watchPublication(item);
    watchPublication(item);
    expect(read()).toHaveLength(1);
    localStorage.setItem(
      "shuzi.publishing.v1",
      JSON.stringify([{ ...item, at: Date.now() - 2 * 24 * 60 * 60 * 1000 }]),
    );
    watchPublication({ ...item, changeId: "c3" });
    expect(read().map((x: { changeId: string }) => x.changeId)).toEqual(["c3"]);
  });
});
