import { describe, expect, it } from "vitest";

import { isPicked, pickedCondition, pickedFrom, togglePicked } from "./column-pick";

describe("列筛选的勾选清单（数据被不知道哪里过滤了）", () => {
  it("从全选里去掉一个值 = 不要这个值，不是只要清单里剩下的", () => {

    const picked = togglePicked(pickedFrom(undefined), "华东", false);
    expect(isPicked(picked, "华东")).toBe(false);
    expect(isPicked(picked, "清单里没有的值")).toBe(true);
    expect(pickedCondition("region", picked)).toEqual({
      column: "region",
      operator: "not_in",
      values: ["华东"],
    });
  });

  it("去掉的又勾回来就是没筛；全不选再勾几个 = 只要这几个", () => {
    const back = togglePicked(togglePicked(pickedFrom(undefined), "华东", false), "华东", true);
    expect(pickedCondition("region", back)).toBeNull();
    const only = togglePicked({ mode: "only", values: [] }, "华南", true);
    expect(pickedCondition("region", only)).toEqual({
      column: "region",
      operator: "in",
      values: ["华南"],
    });
  });

  it("已有的筛选原样恢复成勾选状态", () => {
    expect(pickedFrom({ column: "r", operator: "not_in", values: ["a"] })).toEqual({
      mode: "except",
      values: ["a"],
    });
    expect(pickedFrom({ column: "r", operator: "in", values: ["b"] })).toEqual({
      mode: "only",
      values: ["b"],
    });
    expect(pickedFrom({ column: "r", operator: "like", values: ["c"] })).toEqual({ mode: "all" });
  });
});
