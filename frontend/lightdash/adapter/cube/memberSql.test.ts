import { describe, expect, it } from "vitest";
import type { PublishedSemanticView } from "@/lib/contracts.gen";
import { metricSql } from "./memberSql";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";

describe("指标悬浮卡片里的 SQL", () => {
  it("原文是模型里写的表达式，编译后是套上聚合的样子", () => {
    expect(metricSql({ sql: '{CUBE}."fee"', agg_type: "sum" })).toEqual({
      sql: '{CUBE}."fee"',
      compiledSql: 'SUM({CUBE}."fee")',
    });
    expect(metricSql({ sql: "x", agg_type: "avg" }).compiledSql).toBe("AVG(x)");
    expect(metricSql({ sql: "x", agg_type: "min" }).compiledSql).toBe("MIN(x)");
    expect(metricSql({ sql: "x", agg_type: "max" }).compiledSql).toBe("MAX(x)");
    expect(metricSql({ sql: "x", agg_type: "countDistinct" }).compiledSql).toBe(
      "COUNT(DISTINCT x)",
    );
  });

  it("count 没有 sql 就是数行：写 *，不留空", () => {
    expect(metricSql({ sql: "", agg_type: "count" })).toEqual({
      sql: "*",
      compiledSql: "COUNT(*)",
    });
    expect(metricSql({ agg_type: "count" }).compiledSql).toBe("COUNT(*)");
  });

  it("计算指标（number）的表达式本身就是结果，不再套聚合；什么都没有就留空", () => {
    expect(metricSql({ sql: "{a} / {b}", agg_type: "number" })).toEqual({
      sql: "{a} / {b}",
      compiledSql: "{a} / {b}",
    });
    expect(metricSql({ sql: "", agg_type: "sum" })).toEqual({ sql: "", compiledSql: "" });
    expect(metricSql({})).toEqual({ sql: "", compiledSql: "" });
  });
});

describe("Explore 的字段带上模型里的 SQL", () => {
  const view: PublishedSemanticView = {
    ...MODEL.members[0],
    measures: [
      { name: "fee", label: "手续费", type: "number", agg_type: "sum", sql: '{CUBE}."fee"' },
      { name: "rows", label: "笔数", type: "number", agg_type: "count" },
    ],
    dimensions: [{ name: "side", label: "方向", type: "string", sql: '{CUBE}."side"' }],
  };
  const table = toCubeExplore(MODEL, view).explore.tables[view.name];

  it("指标：原文 + 聚合后的 SQL", () => {
    expect(table.metrics.fee).toMatchObject({
      sql: '{CUBE}."fee"',
      compiledSql: 'SUM({CUBE}."fee")',
    });
    expect(table.metrics.rows).toMatchObject({ sql: "*", compiledSql: "COUNT(*)" });
  });

  it("维度：原文（自定义指标基于维度时会复制它）", () => {
    expect(table.dimensions.side).toMatchObject({ sql: '{CUBE}."side"' });
  });
});
