import { describe, expect, it } from "vitest";
import type { MetricQuery } from "@lightdash/common";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";
import { UNDERLYING_MAX_ROWS, underlyingDimensions, underlyingQuery } from "./underlying";

const withDrill = (drill: string[] | null) => ({
  ...MODEL,
  members: [
    {
      ...MODEL.members[0],
      measures: MODEL.members[0].measures.map((m) =>
        m.name === "book_value" ? { ...m, drill_members: drill } : m,
      ),
    },
  ],
});
const SOURCE: MetricQuery = {
  exploreName: "valuation__asset_view",
  dimensions: ["asset_view_valuation_date_month"],
  metrics: ["asset_view_book_value"],
  filters: {},
  sorts: [],
  limit: 500,
  tableCalculations: [{ name: "x", displayName: "x", sql: "1" }],
  additionalMetrics: [],
};

describe("查看底层数据", () => {
  it("模型写了下钻字段：映射成 showUnderlyingValues，明细只列这些、按写的顺序", () => {
    const model = withDrill(["is_active", "asset_name"]);
    const { explore } = toCubeExplore(model, model.members[0]);
    expect(explore.tables.asset_view.metrics.book_value.showUnderlyingValues).toEqual([
      "is_active",
      "asset_name",
    ]);
    expect(underlyingDimensions(explore, "asset_view_book_value")).toEqual([
      "asset_view_is_active",
      "asset_view_asset_name",
    ]);
  });

  it("没写下钻字段：全部原始维度，时间只给原始值、不给按年 / 月拆出来的", () => {
    const { explore } = toCubeExplore(MODEL, MODEL.members[0]);
    expect(explore.tables.asset_view.metrics.book_value.showUnderlyingValues).toBeUndefined();
    expect(underlyingDimensions(explore, "asset_view_book_value")).toEqual([
      "asset_view_asset_name",
      "asset_view_valuation_date",
      "asset_view_is_active",
    ]);
  });

  it("下钻字段一个都对不上（改过名）：退回全部维度，不给空表", () => {
    const model = withDrill(["gone"]);
    const { explore } = toCubeExplore(model, model.members[0]);
    expect(underlyingDimensions(explore, "asset_view_book_value")).toHaveLength(3);
  });

  it("明细查询：没有度量和表计算，只留维度筛选，行数封顶 5000", () => {
    const { explore } = toCubeExplore(MODEL, MODEL.members[0]);
    const filters = {
      dimensions: { id: "f", and: [] },
      metrics: { id: "m", and: [] },
    } as unknown as MetricQuery["filters"];
    const q = underlyingQuery(SOURCE, explore, {
      underlyingDataItemId: "asset_view_book_value",
      filters,
      limit: 100_000,
    });
    expect(q).toMatchObject({ metrics: [], tableCalculations: [], limit: UNDERLYING_MAX_ROWS });
    expect(q.filters).toEqual({ dimensions: filters.dimensions });
    expect(underlyingQuery(SOURCE, explore, { limit: null }).limit).toBe(UNDERLYING_MAX_ROWS);
    expect(underlyingQuery(SOURCE, explore, {}).limit).toBe(500);
  });
});
