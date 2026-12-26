import { describe, expect, it } from "vitest";

import { followRenames, type ReportRename } from "./follow";


const EXPLORE = "finance__revenue";
const chart = (over: Record<string, unknown> = {}) => ({
  kind: "chart",
  binding: { kind: "cube", model: { id: "finance" }, view_name: "revenue" },
  extra: { keep: true },
  config: {
    tableName: EXPLORE,
    metricQuery: {
      exploreName: EXPLORE,
      dimensions: ["revenue_region"],
      metrics: ["revenue_amount"],
      filters: {
        metrics: {
          id: "g",
          and: [
            {
              id: "r",
              target: { fieldId: "revenue_amount" },
              operator: "greaterThan",
              values: [1],
            },
          ],
        },
      },
      sorts: [{ fieldId: "revenue_amount", descending: true }],
      tableCalculations: [{ name: "share", displayName: "占比", sql: "${revenue.amount} / 100" }],
      limit: 500,
    },
    chartConfig: { type: "table" },
    tableConfig: { columnOrder: ["revenue_region", "revenue_amount", "share"] },
    ...over,
  },
});
const field = (from: string, to: string): ReportRename => ({
  explore: EXPLORE,
  type: "field",
  from,
  to,
});

describe("图表：字段改名", () => {
  it("字段、筛选、排序、表计算、列顺序都跟着改；别的键原样", () => {
    const { definition, changed } = followRenames("chart", chart(), [
      field("revenue_amount", "revenue_amount_tax"),
    ]);
    expect(changed).toBe(true);
    const config = definition.config as Record<string, any>;
    expect(config.metricQuery.metrics).toEqual(["revenue_amount_tax"]);
    expect(config.metricQuery.filters.metrics.and[0].target.fieldId).toBe("revenue_amount_tax");
    expect(config.metricQuery.sorts[0].fieldId).toBe("revenue_amount_tax");
    expect(config.metricQuery.tableCalculations[0].sql).toBe("${revenue.amount_tax} / 100");
    expect(config.tableConfig.columnOrder).toEqual([
      "revenue_region",
      "revenue_amount_tax",
      "share",
    ]);
    expect(config.metricQuery.dimensions).toEqual(["revenue_region"]);
    expect(definition.extra).toEqual({ keep: true });
    expect(definition.binding).toEqual(chart().binding);
  });

  it("别的 explore 的改名不碰它", () => {
    const other = { ...field("revenue_amount", "x"), explore: "finance__costs" };
    const result = followRenames("chart", chart(), [other]);
    expect(result.changed).toBe(false);
    expect(result.definition).toEqual(chart());
  });

  it("没有 tableConfig 的图不凭空多出它", () => {
    const bare = chart({ tableConfig: undefined });
    delete (bare.config as Record<string, unknown>).tableConfig;
    const { definition } = followRenames("chart", bare, [field("revenue_amount", "revenue_n")]);
    expect("tableConfig" in (definition.config as object)).toBe(false);
  });
});

describe("图表：视图改名", () => {
  it("explore 名、字段前缀、表计算引用都换；模型编码里含视图名也不会改坏", () => {
    const revenue = chart({ tableName: "revenue_m__revenue" });
    const config0 = revenue.config as Record<string, any>;
    config0.metricQuery = { ...config0.metricQuery, exploreName: "revenue_m__revenue" };
    const { definition } = followRenames("chart", revenue, [
      { explore: "revenue_m__revenue", type: "view", from: "revenue", to: "sales" },
    ]);
    const config = definition.config as Record<string, any>;
    expect(config.tableName).toBe("revenue_m__sales");
    expect(config.metricQuery.exploreName).toBe("revenue_m__sales");
    expect(config.metricQuery.metrics).toEqual(["sales_amount"]);
    expect(config.metricQuery.tableCalculations[0].sql).toBe("${sales.amount} / 100");
  });
});

describe("看板", () => {
  const dashboard = (filterTable = "revenue") => ({
    kind: "dashboard",
    config: {
      tiles: [{ uuid: "t1", type: "saved_chart" }],
      charts: { c1: chart() },
      filters: {
        dimensions: [
          {
            id: "f1",
            target: { fieldId: `${filterTable}_region`, tableName: filterTable },
            operator: "equals",
            values: ["华东"],
          },
        ],
        metrics: [],
        tableCalculations: [],
      },
    },
  });

  it("内嵌图表和看板筛选都跟着字段改名", () => {
    const { definition, changed } = followRenames("dashboard", dashboard(), [
      field("revenue_region", "revenue_area"),
    ]);
    expect(changed).toBe(true);
    const config = definition.config as Record<string, any>;
    expect(config.charts.c1.config.metricQuery.dimensions).toEqual(["revenue_area"]);
    expect(config.filters.dimensions[0].target).toEqual({
      fieldId: "revenue_area",
      tableName: "revenue",
    });
    expect(config.tiles).toEqual(dashboard().config.tiles);
  });

  it("视图改名：只改 tableName 正好是旧视图的筛选（前缀相同的别的视图不碰）", () => {
    const board = dashboard();
    const filters = board.config.filters as Record<string, any>;
    filters.dimensions.push({
      id: "f2",
      target: { fieldId: "revenue_old_region", tableName: "revenue_old" },
      operator: "equals",
      values: [],
    });
    const { definition } = followRenames("dashboard", board, [
      { explore: EXPLORE, type: "view", from: "revenue", to: "sales" },
    ]);
    const rules = (definition.config as Record<string, any>).filters.dimensions;
    expect(rules[0].target).toEqual({ fieldId: "sales_region", tableName: "sales" });
    expect(rules[1].target).toEqual({ fieldId: "revenue_old_region", tableName: "revenue_old" });
  });

  it("看板没用到这个模型的视图：筛选不改", () => {
    const board = dashboard();
    (board.config as Record<string, unknown>).charts = {};
    const result = followRenames("dashboard", board, [field("revenue_region", "revenue_area")]);
    expect(result.changed).toBe(false);
  });
});

it("数据应用等别的报表：不改", () => {
  const app = { kind: "dataapp", config: { html: "revenue_amount" } };
  expect(followRenames("dataapp", app, [field("revenue_amount", "x")])).toEqual({
    definition: app,
    changed: false,
  });
});
