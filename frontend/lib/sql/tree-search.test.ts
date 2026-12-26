import { describe, expect, it } from "vitest";
import { schemaSearchPlan } from "./tree-search";

describe("schemaSearchPlan", () => {
  it("没有搜索词：只有用户展开过的库才取表，库名不参与，也不强制展开", () => {
    expect(schemaSearchPlan("", "dwd", false)).toMatchObject({ fetch: false, showAllTables: true });
    expect(schemaSearchPlan("", "dwd", true)).toMatchObject({ fetch: true, showAllTables: true });
    expect(schemaSearchPlan("", "dwd", true).forceOpen(5)).toBe(false);
  });

  it("库名命中、没展开过：取表，并且显示该库全部表（词命中的是库不是表）", () => {
    const plan = schemaSearchPlan("dwd", "dwd_sales", false);
    expect(plan.fetch).toBe(true);
    expect(plan.showAllTables).toBe(true);

    expect(plan.forceOpen(0)).toBe(true);
    expect(plan.forceOpen(12)).toBe(true);
  });

  it("库名不命中、没展开过：不取表——这是不让搜索对所有库扇出请求的那一条", () => {
    const plan = schemaSearchPlan("order", "dwd_sales", false);
    expect(plan.fetch).toBe(false);
    expect(plan.forceOpen(0)).toBe(false);
  });

  it("库名不命中、已展开：取表，只按表名过滤；有命中才强制展开", () => {
    const plan = schemaSearchPlan("order", "dwd_sales", true);
    expect(plan.fetch).toBe(true);
    expect(plan.showAllTables).toBe(false);
    expect(plan.forceOpen(0)).toBe(false);
    expect(plan.forceOpen(3)).toBe(true);
  });

  it("大小写不敏感，搜索词前后的空白不算", () => {
    expect(schemaSearchPlan("sales", "DWD_SALES", false).fetch).toBe(true);
    expect(schemaSearchPlan("SALES", "dwd_sales", false).fetch).toBe(true);
    expect(schemaSearchPlan("  sales ", "dwd_sales", false).showAllTables).toBe(true);
    expect(schemaSearchPlan("SALES", "ods", false).fetch).toBe(false);
  });
});
