import { describe, expect, it } from "vitest";

import {
  describeSchedule,
  extraTables,
  freshnessText,
  keptTables,
  schedulableTables,
  shortTime,
  workflowRunHref,
} from "./tasks";

describe("定时能选的表（独立审阅 2026-11-23）", () => {
  it("只列要生成数据的表：引用表、日期表选上了每次执行都失败", () => {
    const tables = [
      { id: "calendar", storage_mode: "materialized" },
      { id: "demo_asset", storage_mode: "query_ref" },
      { id: "calendar_days", storage_mode: "query_ref" },
    ];
    expect(schedulableTables(tables).map((t) => t.id)).toEqual(["calendar"]);
  });

  it("计划里存着、数据集里已经没有的表打开对话框就去掉（否则看不见、取消不了，保存永远被拒）", () => {
    expect(keptTables(["calendar", "gone"], [{ id: "calendar" }, { id: "periods" }])).toEqual([
      "calendar",
    ]);
  });
});

describe("数据截至 / 下次刷新", () => {
  it("短时间按本地时间，不是今年的带年份", () => {
    const local = new Date(2026, 10, 23, 7, 5).toISOString();
    expect(shortTime(local, new Date(2026, 0, 1))).toBe("11-23 07:05");
    expect(shortTime(local, new Date(2027, 0, 1))).toBe("2026-11-23 07:05");
  });

  it("没有数据截至什么都不显示；没配定时只给数据截至", () => {
    expect(freshnessText(undefined)).toBeNull();
    expect(freshnessText({ as_of: null, next_refresh_at: new Date().toISOString() })).toBeNull();
    const asOf = new Date(2026, 10, 23, 7, 30).toISOString();
    const only = freshnessText({ as_of: asOf });
    expect(only).toContain(shortTime(asOf));
    expect(only).not.toContain("·");
    const next = new Date(2026, 10, 24, 7, 30).toISOString();
    const both = freshnessText({ as_of: asOf, next_refresh_at: next });
    expect(both?.split(" · ")).toHaveLength(2);
    expect(both).toContain(shortTime(next));
  });
});

describe("第 5 期：上游触发、多带的表、工作流的运行", () => {
  it("上游触发的计划写最短间隔，不当 cron 解析", () => {
    expect(
      describeSchedule({ cron: "", trigger_mode: "upstream", min_interval_seconds: 900 }),
    ).toContain("15");
    expect(
      describeSchedule({ cron: "0 2 * * *", trigger_mode: "cron", min_interval_seconds: 600 }),
    ).toBe(describeSchedule({ cron: "0 2 * * *" } as never));
  });

  it("多带的表写成“表（原因）；…”，表名能换成显示名", () => {
    expect(extraTables({ b: "读了这次重算的表「订单」" }, (t) => t.toUpperCase())).toBe(
      "B（读了这次重算的表「订单」）",
    );
    expect(extraTables(undefined)).toBe("");
  });

  it("工作流的运行去工作流运行记录页", () => {
    expect(workflowRunHref("a b")).toBe("/workflows/runs?run=a%20b");
  });
});
