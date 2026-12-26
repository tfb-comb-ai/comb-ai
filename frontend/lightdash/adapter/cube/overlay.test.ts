import { describe, expect, it } from "vitest";
import {
  BinType,
  CustomDimensionType,
  FilterOperator,
  MetricType,
  TableCalculationTemplateType,
  type AdditionalMetric,
  type CustomDimension,
  type MetricQuery,
  type TableCalculation,
} from "@lightdash/common";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";
import { calculationPath, fixedNumberRanges, toOverlay } from "./overlay";
import { toNativeQuery } from "./query";
import { toResultRows } from "./results";

const view = MODEL.members[0];
const target = toCubeExplore(MODEL, {
  ...view,
  dimensions: [
    ...view.dimensions,
    {
      name: "face_value",
      label: "面值",
      type: "number",
      description: "",
      format: null,
      agg_type: null,
    },
  ],
});
const q = (over: Partial<MetricQuery> = {}): MetricQuery => ({
  exploreName: "valuation__asset_view",
  dimensions: ["asset_view_asset_name"],
  metrics: ["asset_view_book_value"],
  filters: {},
  sorts: [],
  limit: 500,
  tableCalculations: [],
  ...over,
});
const metric = (over: Partial<AdditionalMetric> = {}): AdditionalMetric => ({
  name: "names",
  label: "资产个数",
  table: "asset_view",
  type: MetricType.COUNT_DISTINCT,
  sql: "${TABLE}.asset_name",
  baseDimensionName: "asset_name",
  ...over,
});
const bin = (over: Record<string, unknown> = {}) =>
  ({
    id: "band",
    name: "面值段",
    table: "asset_view",
    type: CustomDimensionType.BIN,
    dimensionId: "asset_view_face_value",
    binType: BinType.FIXED_WIDTH,
    binWidth: 10,
    ...over,
  }) as CustomDimension;
const calc = (template: Record<string, unknown>, name = "share"): TableCalculation =>
  ({ name, displayName: name, template }) as TableCalculation;
const errorOf = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    const err = (e as { error?: { name: string; message: string } }).error;
    return err ? `${err.name}: ${err.message}` : `plain Error: ${(e as Error).message}`;
  }
  return "no error";
};

describe("toOverlay：自定义指标", () => {
  it("按维度聚合 → OverlayMeasure，字段 ID 映射到 x_ 成员", () => {
    const { overlay, fields } = toOverlay(
      q({ metrics: ["asset_view_names"], additionalMetrics: [metric()] }),
      target,
    );
    expect(overlay).toEqual({
      measures: [
        {
          name: "x_m0",
          label: "资产个数",
          aggregation: "count_distinct",
          base: "asset_name",
          filters: [],
        },
      ],
      bins: [],
      calculations: [],
    });
    expect(fields.get("asset_view_names")).toEqual({ member: "asset_view.x_m0", kind: "measure" });
  });

  it("average → avg、percentile 带百分位；筛选值一律原样字符串（18 位阈值、O'Neil）", () => {
    const { overlay } = toOverlay(
      q({
        additionalMetrics: [
          metric({
            type: MetricType.PERCENTILE,
            percentile: 90,
            baseDimensionName: "face_value",
            filters: [
              {
                id: "f1",
                target: { fieldRef: "asset_view.face_value" },
                operator: FilterOperator.GREATER_THAN,
                values: ["123456789012345678.12"],
              },
              {
                id: "f2",
                target: { fieldRef: "asset_name" },
                operator: FilterOperator.EQUALS,
                values: ["O'Neil"],
              },
            ],
          }),
          metric({ name: "avg", type: MetricType.AVERAGE, baseDimensionName: "face_value" }),
        ],
      }),
      target,
    );
    expect(overlay?.measures).toEqual([
      {
        name: "x_m0",
        label: "资产个数",
        aggregation: "percentile",
        base: "face_value",
        percentile: 90,
        filters: [
          { member: "face_value", operator: "gt", values: ["123456789012345678.12"] },
          { member: "asset_name", operator: "equals", values: ["O'Neil"] },
        ],
      },
      { name: "x_m1", label: "资产个数", aggregation: "avg", base: "face_value", filters: [] },
    ]);
  });

  it("基于指标（Create custom metric 选了 Source metric）→ OverlayMeasure.source：换聚合方式、再加筛选", () => {
    const { overlay, fields } = toOverlay(
      q({
        metrics: ["asset_view_book_value_avg"],
        additionalMetrics: [
          metric({
            name: "book_value_avg",
            label: "账面价值均值",
            type: MetricType.AVERAGE,
            baseMetricName: "book_value",
            baseDimensionName: undefined,
            filters: [
              {
                id: "f1",
                target: { fieldRef: "asset_name" },
                operator: FilterOperator.EQUALS,
                values: ["O'Neil"],
              },
            ],
          }),
        ],
      }),
      target,
    );
    expect(overlay?.measures).toEqual([
      {
        name: "x_m0",
        label: "账面价值均值",
        aggregation: "avg",
        source: "book_value",
        filters: [{ member: "asset_name", operator: "equals", values: ["O'Neil"] }],
      },
    ]);
    expect(overlay?.measures?.[0]).not.toHaveProperty("base");
    expect(fields.get("asset_view_book_value_avg")).toEqual({
      member: "asset_view.x_m0",
      kind: "measure",
    });
  });

  it("基于指标：源不是视图里的度量 → NotSupported（而不是静默当维度）", () => {
    const m = metric({ baseMetricName: "asset_name", baseDimensionName: undefined });
    expect(errorOf(() => toOverlay(q({ additionalMetrics: [m] }), target))).toMatch(
      /^NotSupportedError.*需要一个指标/,
    );
  });

  it("基于带粒度的时间字段、不可翻译的类型 → NotSupported", () => {
    for (const m of [
      metric({ baseDimensionName: "valuation_date_month" }),
      metric({ type: MetricType.SUM_DISTINCT }),
    ]) {
      expect(errorOf(() => toOverlay(q({ additionalMetrics: [m] }), target))).toMatch(
        /^NotSupportedError/,
      );
    }
  });
});

describe("toOverlay：分箱维度", () => {
  it("固定宽度、自定义区间、自定义分组", () => {
    const { overlay, fields } = toOverlay(
      q({
        customDimensions: [
          bin(),
          bin({
            id: "range",
            binType: BinType.CUSTOM_RANGE,
            customRange: [
              { from: undefined, to: 0 },
              { from: 0, to: 100.5 },
              { from: 100.5, to: undefined },
            ],
          }),
          bin({
            id: "who",
            dimensionId: "asset_view_asset_name",
            binType: BinType.CUSTOM_GROUP,
            customGroups: [{ name: "甲组", values: [{ matchType: "exact", value: "O'Neil" }] }],
          }),
        ],
      }),
      target,
    );
    expect(overlay?.bins).toEqual([
      { name: "x_b0", label: "面值段", base: "face_value", kind: "fixed_width", width: "10" },
      {
        name: "x_b1",
        label: "面值段",
        base: "face_value",
        kind: "custom_range",
        ranges: [{ upper: "0" }, { lower: "0", upper: "100.5" }, { lower: "100.5" }],
      },
      {
        name: "x_b2",
        label: "面值段",
        base: "asset_name",
        kind: "custom_group",
        groups: [{ label: "甲组", values: ["O'Neil"] }],
      },
    ]);
    expect(fields.get("band")).toEqual({
      member: "asset_view.x_b0",
      kind: "dimension",
      order: "asset_view.x_b0__order",
    });
  });

  it("固定箱数用预先查到的精确区间；没给区间、SQL 维度、非精确匹配分组 → 报错", () => {
    const fixed = bin({ binType: BinType.FIXED_NUMBER, binNumber: 3 });
    const ranges = new Map([["band", [{ upper: "1" }, { lower: "1" }]]]);
    expect(toOverlay(q({ customDimensions: [fixed] }), target, ranges).overlay?.bins).toEqual([
      {
        name: "x_b0",
        label: "面值段",
        base: "face_value",
        kind: "custom_range",
        ranges: ranges.get("band"),
      },
    ]);
    expect(errorOf(() => toOverlay(q({ customDimensions: [fixed] }), target))).toMatch(/固定箱数/);
    const sql = {
      id: "s",
      name: "s",
      table: "asset_view",
      type: CustomDimensionType.SQL,
      sql: "1",
    };
    expect(errorOf(() => toOverlay(q({ customDimensions: [sql as never] }), target))).toMatch(
      /^NotSupportedError.*SQL 自定义维度不能直接用于查询/,
    );
    const startsWith = bin({
      binType: BinType.CUSTOM_GROUP,
      dimensionId: "asset_view_asset_name",
      customGroups: [{ name: "g", values: [{ matchType: "startsWith", value: "A" }] }],
    });
    expect(errorOf(() => toOverlay(q({ customDimensions: [startsWith] }), target))).toMatch(
      /^NotSupportedError/,
    );
  });
});

describe("fixedNumberRanges", () => {
  it("按十进制精确等分，首尾开口；最小等于最大时一个箱", () => {
    expect(fixedNumberRanges("0.1", "0.4", 3)).toEqual([
      { upper: "0.2" },
      { lower: "0.2", upper: "0.3" },
      { lower: "0.3" },
    ]);
    expect(fixedNumberRanges("-123456789012345678.5", "123456789012345678.5", 2)).toEqual([
      { upper: "0" },
      { lower: "0" },
    ]);
    expect(fixedNumberRanges("5", "5", 4)).toEqual([{ lower: "5" }]);
  });
});

describe("toOverlay：表计算模板", () => {
  it("占列合计（含分区）与排名（上游是升序、全局）", () => {
    const { overlay, fields } = toOverlay(
      q({
        tableCalculations: [
          calc({
            type: TableCalculationTemplateType.PERCENT_OF_COLUMN_TOTAL,
            fieldId: "asset_view_book_value",
            partitionBy: ["asset_view_asset_name"],
          }),
          calc(
            { type: TableCalculationTemplateType.RANK_IN_COLUMN, fieldId: "asset_view_book_value" },
            "rk",
          ),
        ],
      }),
      target,
    );
    expect(overlay?.calculations).toEqual([
      {
        name: "x_c0",
        label: "share",
        kind: "percent_of_total",
        measure: "book_value",
        partition: ["asset_name"],
      },
      {
        name: "x_c1",
        label: "rk",
        kind: "rank",
        measure: "book_value",
        descending: false,
        partition: [],
      },
    ]);
    expect(fields.get("share")).toEqual({ member: "asset_view.x_c0", kind: "measure" });
  });

  it("表计算可以基于自定义指标", () => {
    const { overlay } = toOverlay(
      q({
        additionalMetrics: [metric()],
        tableCalculations: [
          calc({ type: TableCalculationTemplateType.RANK_IN_COLUMN, fieldId: "asset_view_names" }),
        ],
      }),
      target,
    );
    expect(overlay?.calculations?.[0].measure).toBe("x_m0");
  });

  it("非可加指标的占比、上一值 / 环比 / 累计、公式、窗口函数不进叠加（1b-2 在结果集上算）", () => {


    const share = (fieldId: string) =>
      calc({ type: TableCalculationTemplateType.PERCENT_OF_COLUMN_TOTAL, fieldId });
    expect(
      toOverlay(q({ tableCalculations: [share("asset_view_asset_count")] }), target).overlay
        ?.calculations?.[0].measure,
    ).toBe("asset_count");
    const asc = [{ fieldId: "asset_view_valuation_date_month", order: "asc" as const }];
    const others: TableCalculation[] = [
      share("asset_view_avg_rate"),
      calc({
        type: TableCalculationTemplateType.RUNNING_TOTAL,
        fieldId: "asset_view_book_value",
        orderBy: asc,
      }),
      calc({
        type: TableCalculationTemplateType.PERCENT_CHANGE_FROM_PREVIOUS,
        fieldId: "asset_view_book_value",
        orderBy: asc,
        partitionBy: [],
      }),
      { name: "f", displayName: "f", formula: "=1" } as TableCalculation,
      calc({
        type: TableCalculationTemplateType.WINDOW_FUNCTION,
        windowFunction: "row_number",
        fieldId: null,
        orderBy: [],
        partitionBy: [],
      }),
    ];
    for (const c of others) {
      const query = q({ dimensions: ["asset_view_valuation_date_month"], tableCalculations: [c] });
      expect(toOverlay(query, target).overlay).toBeNull();
      expect(calculationPath(c, query, target)).toBe("post");
    }
  });
});

describe("toNativeQuery 带叠加", () => {
  it("自定义字段映射到 x_ 成员；按分箱排序改用序号并补进维度", () => {
    const request = toNativeQuery(
      q({
        dimensions: ["asset_view_asset_name", "band"],
        metrics: ["asset_view_names"],
        sorts: [{ fieldId: "band", descending: false }],
        additionalMetrics: [metric()],
        customDimensions: [bin()],
        tableCalculations: [
          calc({ type: TableCalculationTemplateType.RANK_IN_COLUMN, fieldId: "asset_view_names" }),
        ],
      }),
      target,
    );
    expect(request.overlay?.measures?.[0].name).toBe("x_m0");
    expect(request.query).toMatchObject({
      dimensions: ["asset_view.asset_name", "asset_view.x_b0", "asset_view.x_b0__order"],
      measures: ["asset_view.x_m0", "asset_view.x_c0"],
      order: [["asset_view.x_b0__order", "asc"]],
    });
  });

  it("没有自定义成员时不带 overlay", () => {
    expect(toNativeQuery(q(), target).overlay).toBeUndefined();
  });
});

describe("toResultRows 带叠加", () => {
  it("Cube 结果键 asset_view.x_c0 → 表计算字段 share；占比按百分比格式化", () => {
    const query = q({
      tableCalculations: [
        {
          ...calc({
            type: TableCalculationTemplateType.PERCENT_OF_COLUMN_TOTAL,
            fieldId: "asset_view_book_value",
          }),
          format: { type: "percent", round: 2 },
        } as TableCalculation,
      ],
    });
    const rows = toResultRows(
      [
        {
          "asset_view.asset_name": "A",
          "asset_view.book_value": "1.5",
          "asset_view.x_c0": "0.33333333333333333333",
        },
      ],
      ["asset_view_asset_name", "asset_view_book_value", "share"],
      target,
      query,
    );
    expect(rows[0].share.value).toEqual({ raw: "0.33333333333333333333", formatted: "33.33%" });
  });
});
