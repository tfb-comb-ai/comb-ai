import { describe, expect, it } from "vitest";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { MODEL } from "./cube/model.test.fixture";
import { previewHandoff } from "./preview-handoff";
import { previewExploreName, type PreviewSource } from "./preview";
import { t } from "@/lib/perf/text";

const source: PreviewSource = {
  model: MODEL,
  path: "/spaces/s1/code/changes/c1/preview",
  artifactId: "art1",
};
const request = (query: Record<string, unknown>) =>
  ({ model_id: "valuation", view: "asset_view", query }) as unknown as NativeQueryRequest;
const versionOf = (search: string) =>
  JSON.parse(new URLSearchParams(search).get("create_saved_chart_version")!);

describe("previewHandoff：试查询里改过的请求 → 试查询探索页的初始路由", () => {
  it("路径是预览视图（draft~ 名），查询状态在 create_saved_chart_version 里，字段是预览视图的字段", () => {
    const out = previewHandoff(
      source,
      request({
        dimensions: ["asset_view.asset_name"],
        measures: ["asset_view.book_value"],
        order: [["asset_view.book_value", "desc"]],
        limit: 5000,
      }),
      "s1",
    );
    const name = previewExploreName("valuation", "asset_view");
    expect(out.path).toBe(`/projects/s1/tables/${encodeURIComponent(name)}`);
    const version = versionOf(out.search);
    expect(version.tableName).toBe(name);
    expect(version.metricQuery).toMatchObject({
      exploreName: name,
      dimensions: ["asset_view_asset_name"],
      metrics: ["asset_view_book_value"],
      sorts: [{ fieldId: "asset_view_book_value", descending: true }],
      limit: 5000,
    });
    expect(version.chartConfig.type).toBe("table");
    expect(out.dropped).toBe(0);
  });

  it("试跑改的日期范围（timeDimensions 的 dateRange）带成取数页的日期筛选，探索页里看得见、能改", () => {
    const out = previewHandoff(
      source,
      request({
        measures: ["asset_view.book_value"],
        timeDimensions: [
          {
            dimension: "asset_view.valuation_date",
            granularity: "month",
            dateRange: ["2025-11-05", "2026-11-04"],
          },
        ],
      }),
      "s1",
    );
    const { metricQuery } = versionOf(out.search);

    expect(metricQuery.dimensions).toEqual(["asset_view_valuation_date_month"]);
    const filters = JSON.stringify(metricQuery.filters);
    expect(filters).toContain("asset_view_valuation_date");
    expect(filters).toContain("2025-11-05");
    expect(filters).toContain("2026-11-04");
  });

  it("没有粒度、只有日期范围的时间维度：只带成筛选，不多出一列", () => {
    const out = previewHandoff(
      source,
      request({
        measures: ["asset_view.book_value"],
        timeDimensions: [
          { dimension: "asset_view.valuation_date", dateRange: ["2026-01-01", "2026-02-01"] },
        ],
      }),
      "s1",
    );
    const { metricQuery } = versionOf(out.search);
    expect(metricQuery.dimensions).toEqual([]);
    expect(JSON.stringify(metricQuery.filters)).toContain("2026-01-01");
  });

  it("还原不了的筛选丢掉并计数，不带一条意思变了的", () => {
    const out = previewHandoff(
      source,
      request({
        measures: ["asset_view.book_value"],
        filters: [{ member: "asset_view.asset_name", operator: "wat", values: ["x"] }],
      }),
      "s1",
    );
    expect(out.dropped).toBe(1);
  });

  it("请求的视图不在预览产物里：报错，不拿别的视图顶", () => {
    expect(() =>
      previewHandoff(source, { ...request({}), view: "nope" } as NativeQueryRequest, "s1"),
    ).toThrow(/nope/);
  });

  it("用了自定义指标 / 表计算（overlay / post）的请求不能带回：探索页里没有它们的字段", () => {
    for (const extra of [
      { overlay: { measures: [{ name: "x_m0", label: "本期" }] } },
      { post: { calculations: [{ name: "x_c0", sql: "1", label: "差值" }] } },
    ])
      expect(() =>
        previewHandoff(
          source,
          { ...request({ measures: ["asset_view.book_value"] }), ...extra } as NativeQueryRequest,
          "s1",
        ),
      ).toThrow(t.bringBackBlocked());
  });

  it("相对日期范围（字符串）还原不了：计入丢弃数，不悄悄吞掉", () => {
    const out = previewHandoff(
      source,
      request({
        measures: ["asset_view.book_value"],
        timeDimensions: [{ dimension: "asset_view.valuation_date", dateRange: "last year" }],
      }),
      "s1",
    );
    expect(out.dropped).toBe(1);
    expect(JSON.stringify(versionOf(out.search).metricQuery.filters)).not.toContain("last year");
  });
});
