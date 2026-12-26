import { beforeEach, describe, expect, it } from "vitest";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import type { Backend } from "../api/backend";
import { MODEL } from "../cube/model.test.fixture";
import { buildChartDocument } from "./chart-document";
import { clearTargetCache } from "./explore-meta";
import { buildExploreHandoff } from "./open-in-explorer";
import type { ChartSpec } from "./spec";


const published = [
  { id: "valuation", name: "估值模型", space_id: "sp1", views: ["asset_view"], members: [] },
  { id: "valuation", name: "别的空间的同名模型", space_id: "sp2", views: [], members: [] },
  { id: "other", name: "无关模型", views: [], members: [] },
];
const backend: Backend = {
  get: ((path: string) =>
    Promise.resolve(
      path.startsWith("/semantic-models/published") ? published : MODEL,
    )) as Backend["get"],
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

describe("buildChartDocument：对话里的图 + 它的查询 → 平台图表的定义", () => {
  it("和“在探索中打开”是同一条转换：配置就是它交接的那份图表版本", async () => {
    const out = await buildChartDocument(request, chart, "u1", "sp1", backend);
    const handoff = await buildExploreHandoff(request, chart, "u1", backend);
    const version = JSON.parse(
      new URLSearchParams(handoff.params).get("create_saved_chart_version")!,
    );
    expect(out.document.kind).toBe("chart");
    expect(out.document.config).toEqual(version);
    expect(out.dropped).toBe(handoff.dropped);
    expect(out.dropped).toBe(1);
  });

  it("绑定的是当前空间里已发布的那个模型（同名的别的空间的不算）和这个视图", async () => {
    const out = await buildChartDocument(request, chart, "u1", "sp1", backend);
    expect(out.document.binding).toMatchObject({
      kind: "cube",
      view_name: "asset_view",
      model: { id: "valuation", name: "估值模型", space_id: "sp1" },
    });
  });

  it("模型没发布 / 不在这个空间 / 没有权限：抛错带模型名，不存一个绑不上的图", async () => {
    await expect(buildChartDocument(request, chart, "u1", "sp-none", backend)).rejects.toThrow(
      /valuation/,
    );
  });

  it("透视配置（series_by）带上，没有就没有这个键", async () => {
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
    const pivoted = await buildChartDocument(withTime, grouped, "u1", "sp1", backend);
    expect(pivoted.document.config).toHaveProperty("pivotConfig.columns", [
      "asset_view_asset_name",
    ]);
    const plain = await buildChartDocument(request, chart, "u1", "sp1", backend);
    expect(plain.document.config).not.toHaveProperty("pivotConfig");
  });

  it("带对比计算列的请求存不了（探索页里没有这些字段）", async () => {
    const compare = {
      ...request,
      overlay: {
        measures: [{ name: "x_cur", label: "本期", aggregation: "sum", source: "book_value" }],
      },
    } as unknown as NativeQueryRequest;
    await expect(buildChartDocument(compare, chart, "u1", "sp1", backend)).rejects.toThrow(
      /对比计算列/,
    );
  });

  it("产物里没有查询结果行：定义只有查询、图的配置和模型的元数据", async () => {
    const out = await buildChartDocument(request, chart, "u1", "sp1", backend);
    const text = JSON.stringify(out.document);
    expect(Object.keys(out.document).sort()).toEqual(["binding", "config", "kind"]);
    expect(Object.keys(out.document.config as object).sort()).toEqual([
      "chartConfig",
      "metricQuery",
      "tableConfig",
      "tableName",
    ]);

    expect(text).not.toMatch(/"(rows|data|results)"\s*:/);
  });

  it("给卡片看的摘要：模型、视图、维度、度量、图型", async () => {
    const out = await buildChartDocument(request, chart, "u1", "sp1", backend);
    expect(out.summary).toEqual({
      modelId: "valuation",
      modelName: "估值模型",
      view: "asset_view",
      dimensions: ["asset_view.asset_name"],
      measures: ["asset_view.book_value"],
      chartType: "column",
    });
  });
});
