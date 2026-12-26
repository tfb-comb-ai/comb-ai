import { describe, expect, it } from "vitest";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { toCubeExplore } from "../cube/explore";
import { MODEL } from "../cube/model.test.fixture";
import { toNativeQuery } from "../cube/query";
import { toResultRows } from "../cube/results";
import { fromNative } from "./from-native";

const target = toCubeExplore(MODEL, MODEL.members[0]!, "zh-CN");
const request = (query: Record<string, unknown>): NativeQueryRequest =>
  ({
    model_id: "valuation",
    view: "asset_view",
    query: { dimensions: [], timeDimensions: [], measures: [], filters: [], order: [], ...query },
  }) as NativeQueryRequest;


const roundTrip = (req: NativeQueryRequest) => {
  const { metricQuery } = fromNative(req, target);
  const back = toNativeQuery(metricQuery, target);
  const pick = (r: NativeQueryRequest) => {
    const q = r.query as Record<string, unknown>;
    return {
      dimensions: q.dimensions,
      timeDimensions: q.timeDimensions,
      measures: q.measures,
      order: q.order,
      limit: q.limit,
    };
  };
  expect(pick(back)).toEqual(pick(req));
};

describe("fromNative：成员 ↔ 字段 ID", () => {
  it("维度、度量、排序、上限都映射到 Lightdash 的字段 ID", () => {
    const req = request({
      dimensions: ["asset_view.asset_name"],
      measures: ["asset_view.book_value", "asset_view.asset_count"],
      order: [["asset_view.book_value", "desc"]],
      limit: 100,
    });
    const { metricQuery, fieldIds } = fromNative(req, target);
    expect(metricQuery.exploreName).toBe(target.explore.name);
    expect(metricQuery.dimensions).toEqual(["asset_view_asset_name"]);
    expect(metricQuery.metrics).toEqual(["asset_view_book_value", "asset_view_asset_count"]);
    expect(metricQuery.sorts).toEqual([{ fieldId: "asset_view_book_value", descending: true }]);
    expect(metricQuery.limit).toBe(100);
    expect(metricQuery.filters).toEqual({});
    expect(metricQuery.tableCalculations).toEqual([]);
    expect(fieldIds).toEqual([
      "asset_view_asset_name",
      "asset_view_book_value",
      "asset_view_asset_count",
    ]);
    roundTrip(req);
  });

  it("时间维度带粒度：字段 ID 是带粒度后缀的那个，往返不丢粒度", () => {
    const req = request({
      timeDimensions: [{ dimension: "asset_view.valuation_date", granularity: "month" }],
      measures: ["asset_view.book_value"],
      order: [["asset_view.valuation_date", "asc"]],
      limit: 24,
    });
    const { metricQuery, memberToField } = fromNative(req, target);
    expect(metricQuery.dimensions).toEqual(["asset_view_valuation_date_month"]);
    expect(metricQuery.sorts).toEqual([
      { fieldId: "asset_view_valuation_date_month", descending: false },
    ]);

    expect(memberToField.get("asset_view.valuation_date")).toBe("asset_view_valuation_date_month");
    expect(memberToField.get("asset_view.book_value")).toBe("asset_view_book_value");
    roundTrip(req);
  });

  it("没有度量、没有排序也行", () => {
    roundTrip(request({ dimensions: ["asset_view.asset_name"], limit: 10 }));
  });

  it("维度与时间维度混用时各归各位", () => {
    roundTrip(
      request({
        dimensions: ["asset_view.asset_name"],
        timeDimensions: [{ dimension: "asset_view.valuation_date", granularity: "year" }],
        measures: ["asset_view.avg_rate"],
        limit: 5,
      }),
    );
  });

  it("不在模型里的成员报错并带上成员名", () => {
    expect(() => fromNative(request({ measures: ["asset_view.nope"] }), target)).toThrow(
      /asset_view\.nope/,
    );
  });

  it("排序用的成员不在查询里就丢掉（不报错）", () => {
    const req = request({
      dimensions: ["asset_view.asset_name"],
      order: [["asset_view.book_value", "desc"]],
    });
    expect(fromNative(req, target).metricQuery.sorts).toEqual([]);
  });
});

describe("fromNative：归因对比编译出的请求（叠加度量 + 后处理列）", () => {
  const compare = {
    model_id: "valuation",
    view: "asset_view",
    query: {
      dimensions: ["asset_view.asset_name"],
      measures: ["asset_view.x_cur", "asset_view.x_prev"],
      timeDimensions: [
        { dimension: "asset_view.valuation_date", dateRange: ["2026-09-01", "2026-10-31"] },
      ],
      filters: [],
      order: [],
      limit: 100,
    },
    overlay: {
      measures: [
        { name: "x_cur", label: "本期", aggregation: "sum", source: "book_value" },
        { name: "x_prev", label: "对比期", aggregation: "sum", source: "book_value" },
      ],
    },
    post: {
      calculations: [
        { name: "x_c0", label: "差值", sql: "1", whole_column: false },
        { name: "x_c1", label: "变化率", sql: "1", whole_column: false },
      ],
      order: [["x_c0", "desc"]],
    },
  } as unknown as NativeQueryRequest;

  it("叠加度量和后处理列按请求里的定义造字段：显示名取 label，不去查模型", () => {
    const mapped = fromNative(compare, target);
    expect(mapped.fieldIds).toEqual([
      "asset_view_asset_name",
      "asset_view_x_cur",
      "asset_view_x_prev",
      "asset_view_x_c0",
      "asset_view_x_c1",
    ]);

    expect(mapped.memberToField.get("asset_view.x_cur")).toBe("asset_view_x_cur");
    expect(mapped.memberToField.get("x_c0")).toBe("asset_view_x_c0");
    const metrics = mapped.target.explore.tables.asset_view!.metrics;
    expect(metrics.x_cur!.label).toBe("本期");
    expect(metrics.x_c0!.label).toBe("差值");

    expect(metrics.x_c1!.formatOptions).toMatchObject({ type: "percent" });
    expect(metrics.x_c0!.formatOptions).toBeUndefined();
    expect(mapped.metricQuery.metrics).toEqual([
      "asset_view_x_cur",
      "asset_view_x_prev",
      "asset_view_x_c0",
      "asset_view_x_c1",
    ]);
  });

  it("结果映射对得上返回行的键：叠加度量是“视图.名”，后处理列是裸名；金额原样不转数字", () => {
    const mapped = fromNative(compare, target);
    const rows = toResultRows(
      [
        {
          "asset_view.asset_name": "A",
          "asset_view.x_cur": "123456789012345678.13",
          "asset_view.x_prev": null,
          x_c0: "123456789012345678.13",
          x_c1: null,
        },
      ],
      mapped.fieldIds,
      mapped.target,
    );
    expect(rows[0]!.asset_view_x_cur!.value.raw).toBe("123456789012345678.13");
    expect(rows[0]!.asset_view_x_c0!.value.raw).toBe("123456789012345678.13");
    expect(rows[0]!.asset_view_x_prev!.value.raw).toBeNull();
  });

  it("不改传进来的 target（它在缓存里被别的图共用）", () => {
    fromNative(compare, target);
    expect(target.fields.has("asset_view_x_c0")).toBe(false);
    expect(target.explore.tables.asset_view!.metrics.x_cur).toBeUndefined();
  });

  it("没有在请求里定义的计算列报错并带上名字", () => {
    const broken = {
      ...compare,
      post: { calculations: [{ name: "x_c0", label: "差值" }] },
      query: { ...(compare.query as object), measures: ["asset_view.x_cur", "asset_view.x_zzz"] },
    } as unknown as NativeQueryRequest;
    expect(() => fromNative(broken, target)).toThrow(/x_zzz/);
  });
});

describe("fromNative：叠加的表计算和分箱（对话里“占全部欠款比”画图报“成员不在模型里”）", () => {
  const req = {
    model_id: "valuation",
    view: "asset_view",
    query: {
      dimensions: ["asset_view.asset_name", "asset_view.x_band"],
      measures: ["asset_view.book_value", "asset_view.x_share"],
      timeDimensions: [],
      filters: [],
      order: [["asset_view.book_value", "desc"]],
      limit: 10,
    },
    overlay: {
      calculations: [
        { kind: "percent_of_total", name: "x_share", label: "占比", measure: "book_value" },
      ],
      bins: [
        { name: "x_band", label: "分档", base: "asset_name", kind: "fixed_width", width: "10" },
      ],
    },
  } as unknown as NativeQueryRequest;

  it("表计算按度量、分箱按维度造字段，占比类按百分比显示", () => {
    const mapped = fromNative(req, target);
    expect(mapped.memberToField.get("asset_view.x_share")).toBe("asset_view_x_share");
    expect(mapped.memberToField.get("asset_view.x_band")).toBe("asset_view_x_band");
    const table = mapped.target.explore.tables.asset_view!;
    expect(table.metrics.x_share!.label).toBe("占比");
    expect(table.metrics.x_share!.formatOptions).toMatchObject({ type: "percent" });
    expect(table.dimensions.x_band!.label).toBe("分档");
    expect(mapped.metricQuery.dimensions).toContain("asset_view_x_band");
  });
});
