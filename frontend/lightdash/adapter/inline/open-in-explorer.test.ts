import { beforeEach, describe, expect, it } from "vitest";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import type { Backend } from "../api/backend";
import { exploreNameOf } from "../explore-handoff";
import { MODEL } from "../cube/model.test.fixture";
import { clearTargetCache } from "./explore-meta";
import { buildExploreHandoff } from "./open-in-explorer";
import type { ChartSpec } from "./spec";

const backend: Backend = {
  get: (() => Promise.resolve(MODEL)) as Backend["get"],
  send: () => Promise.reject(new Error("不该调用")),
};
const request = {
  model_id: "valuation",
  view: "asset_view",
  query: {
    dimensions: ["asset_view.asset_name"],
    timeDimensions: [],
    measures: ["asset_view.book_value"],
    filters: [
      { member: "asset_view.asset_name", operator: "contains", values: ["楼"] },
      { member: "asset_view.asset_name", operator: "wat", values: ["x"] },
    ],
    order: [["asset_view.book_value", "desc"]],
    limit: 50,
  },
} as unknown as NativeQueryRequest;
const chart = {
  version: 1,
  type: "column",
  x: "asset_view.asset_name",
  y: [{ member: "asset_view.book_value" }],
  style: { number_format: "currency" },
} as ChartSpec;

beforeEach(clearTargetCache);

describe("buildExploreHandoff：图 + 查询 → 取数页的交接参数", () => {
  it("路径是取数页地址（认得出 Explore 名），参数是 create_saved_chart_version 的 JSON", async () => {
    const out = await buildExploreHandoff(request, chart, "u1", backend);
    expect(exploreNameOf(out.path)).toBe("valuation__asset_view");
    const version = JSON.parse(new URLSearchParams(out.params).get("create_saved_chart_version")!);
    expect(version.tableName).toBe("valuation__asset_view");
    expect(version.metricQuery).toMatchObject({
      exploreName: "valuation__asset_view",
      dimensions: ["asset_view_asset_name"],
      metrics: ["asset_view_book_value"],
      sorts: [{ fieldId: "asset_view_book_value", descending: true }],
      limit: 50,
      metricOverrides: { asset_view_book_value: { formatOptions: { type: "currency" } } },
    });
    expect(version.chartConfig.type).toBe("cartesian");
    expect(version.tableConfig).toEqual({
      columnOrder: ["asset_view_asset_name", "asset_view_book_value"],
    });
  });

  it("还原得了的筛选带上，还原不了的计数返回", async () => {
    const out = await buildExploreHandoff(request, chart, "u1", backend);
    const version = JSON.parse(new URLSearchParams(out.params).get("create_saved_chart_version")!);
    expect(version.metricQuery.filters.dimensions.and).toHaveLength(1);
    expect(out.dropped).toBe(1);
  });

  it("series_by 变成透视配置", async () => {
    const grouped = {
      ...chart,
      x: "asset_view.valuation_date",
      series_by: "asset_view.asset_name",
    } as ChartSpec;
    const withTime = {
      ...request,
      query: {
        ...request.query,
        timeDimensions: [{ dimension: "asset_view.valuation_date", granularity: "month" }],
      },
    } as NativeQueryRequest;
    const out = await buildExploreHandoff(withTime, grouped, "u1", backend);
    const version = JSON.parse(new URLSearchParams(out.params).get("create_saved_chart_version")!);
    expect(version.pivotConfig).toEqual({ columns: ["asset_view_asset_name"] });
  });

  it("带对比计算列（叠加度量、后处理列）的请求不交接：探索页里没有这些字段", async () => {
    const compare = {
      ...request,
      overlay: {
        measures: [{ name: "x_cur", label: "本期", aggregation: "sum", source: "book_value" }],
      },
    } as unknown as NativeQueryRequest;
    await expect(buildExploreHandoff(compare, chart, "u1", backend)).rejects.toThrow(
      /不能在探索中打开/,
    );
  });

  it("关联了数据表（join）的请求不交接：探索页里没有表的列，交接过去会悄悄丢掉关联", async () => {
    const joined = {
      ...request,
      join: {
        table: "stores",
        on: [{ member: "asset_view.asset_name", column: "name" }],
        columns: ["region"],
      },
    } as unknown as NativeQueryRequest;
    await expect(buildExploreHandoff(joined, chart, "u1", backend)).rejects.toThrow(
      /关联了一张数据表.*不能在探索中打开/,
    );
  });
});
