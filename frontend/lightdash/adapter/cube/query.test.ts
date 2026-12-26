import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilterOperator, type FilterRule, type MetricQuery } from "@lightdash/common";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";
import { toNativeQuery, totalsQuery } from "./query";

const target = toCubeExplore(MODEL, MODEL.members[0]);
const q = (over: Partial<MetricQuery> = {}): MetricQuery => ({
  exploreName: "valuation__asset_view",
  dimensions: ["asset_view_asset_name", "asset_view_valuation_date_month"],
  metrics: ["asset_view_book_value"],
  filters: {},
  sorts: [{ fieldId: "asset_view_book_value", descending: true }],
  limit: 500,
  tableCalculations: [],
  ...over,
});
const rule = (
  fieldId: string,
  operator: FilterOperator,
  values?: unknown[],
  extra: Partial<FilterRule> = {},
): FilterRule => ({ id: fieldId + operator, target: { fieldId }, operator, values, ...extra });
const errorName = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { error?: { name: string } }).error?.name ?? "plain Error";
  }
  return "no error";
};

describe("toNativeQuery", () => {
  it("维度、时间粒度、度量、排序、行数", () => {
    expect(toNativeQuery(q(), target)).toEqual({
      model_id: "valuation",
      view: "asset_view",
      query: {
        dimensions: ["asset_view.asset_name"],
        timeDimensions: [{ dimension: "asset_view.valuation_date", granularity: "month" }],
        measures: ["asset_view.book_value"],
        filters: [],
        order: [["asset_view.book_value", "desc"]],
        limit: 500,
      },
    });
  });

  it("同一时间维度两个粒度，各成一条 timeDimension；raw 走普通维度", () => {
    const out = toNativeQuery(
      q({
        dimensions: [
          "asset_view_valuation_date_month",
          "asset_view_valuation_date_year",
          "asset_view_valuation_date_raw",
        ],
        sorts: [
          { fieldId: "asset_view_valuation_date_year", descending: false },
          { fieldId: "asset_view_valuation_date_month", descending: true },
        ],
      }),
      target,
    ).query;
    expect(out.timeDimensions).toEqual([
      { dimension: "asset_view.valuation_date", granularity: "month" },
      { dimension: "asset_view.valuation_date", granularity: "year" },
    ]);
    expect(out.dimensions).toEqual(["asset_view.valuation_date"]);

    expect(out.order).toEqual([["asset_view.valuation_date", "asc"]]);
  });

  it("维度筛选与指标筛选：运算符映射、and/or 嵌套、disabled 与空值跳过", () => {
    const out = toNativeQuery(
      q({
        filters: {
          dimensions: {
            id: "d",
            or: [
              rule("asset_view_asset_name", FilterOperator.EQUALS, ["A", "B"]),
              {
                id: "inner",
                and: [
                  rule("asset_view_asset_name", FilterOperator.INCLUDE, ["债"]),
                  rule("asset_view_asset_name", FilterOperator.NOT_NULL),
                  rule("asset_view_asset_name", FilterOperator.EQUALS, []),
                  rule("asset_view_asset_name", FilterOperator.EQUALS, ["X"], { disabled: true }),
                ],
              },
            ],
          },
          metrics: {
            id: "m",
            and: [rule("asset_view_book_value", FilterOperator.GREATER_THAN, [1000])],
          },
        },
      }),
      target,
    ).query;
    expect(out.filters).toEqual([
      {
        or: [
          { member: "asset_view.asset_name", operator: "equals", values: ["A", "B"] },
          {
            and: [
              { member: "asset_view.asset_name", operator: "contains", values: ["债"] },
              { member: "asset_view.asset_name", operator: "set" },
            ],
          },
        ],
      },
      { and: [{ member: "asset_view.book_value", operator: "gt", values: ["1000"] }] },
    ]);
  });

  it("日期字段：between → inDateRange，lessThan → beforeDate；相对日期明确报错", () => {
    const f = (r: FilterRule) =>
      toNativeQuery(q({ filters: { dimensions: { id: "d", and: [r] } } }), target).query.filters;
    expect(
      f(
        rule("asset_view_valuation_date_day", FilterOperator.IN_BETWEEN, [
          "2024-01-01",
          "2024-03-31",
        ]),
      ),
    ).toEqual([
      {
        and: [
          {
            member: "asset_view.valuation_date",
            operator: "inDateRange",
            values: ["2024-01-01", "2024-03-31"],
          },
        ],
      },
    ]);
    expect(
      f(rule("asset_view_valuation_date_day", FilterOperator.LESS_THAN, ["2024-01-01"])),
    ).toEqual([
      {
        and: [
          { member: "asset_view.valuation_date", operator: "beforeDate", values: ["2024-01-01"] },
        ],
      },
    ]);

    expect(
      errorName(() =>
        f(rule("asset_view_valuation_date_day", FilterOperator.IN_PERIOD_TO_DATE, [])),
      ),
    ).toBe("NotSupportedError");
  });

  it("带粒度的日期筛选展开成整个粒度区间（1a-2 终审 C1）", () => {
    const f = (fieldId: string, op: FilterOperator, values: unknown[]) =>
      toNativeQuery(
        q({ filters: { dimensions: { id: "d", and: [rule(fieldId, op, values)] } } }),
        target,
      ).query.filters;
    const leafOf = (x: unknown) => (x as { and: unknown[] }[])[0].and[0];
    const m = "asset_view.valuation_date";

    expect(
      leafOf(f("asset_view_valuation_date_month", FilterOperator.EQUALS, ["2024-01"])),
    ).toEqual({
      member: m,
      operator: "inDateRange",
      values: ["2024-01-01", "2024-01-31"],
    });
    expect(leafOf(f("asset_view_valuation_date_year", FilterOperator.EQUALS, ["2024"]))).toEqual({
      member: m,
      operator: "inDateRange",
      values: ["2024-01-01", "2024-12-31"],
    });

    expect(
      leafOf(f("asset_view_valuation_date_month", FilterOperator.EQUALS, ["2024-02"])),
    ).toMatchObject({
      values: ["2024-02-01", "2024-02-29"],
    });
    expect(
      leafOf(f("asset_view_valuation_date_quarter", FilterOperator.EQUALS, ["2024-05-10"])),
    ).toMatchObject({ values: ["2024-04-01", "2024-06-30"] });
    expect(
      leafOf(f("asset_view_valuation_date_week", FilterOperator.EQUALS, ["2024-01-17"])),
    ).toMatchObject({ values: ["2024-01-15", "2024-01-21"] });

    expect(
      leafOf(f("asset_view_valuation_date_month", FilterOperator.GREATER_THAN, ["2024-01"])),
    ).toEqual({
      member: m,
      operator: "afterDate",
      values: ["2024-01-31T23:59:59.999"],
    });
    expect(
      leafOf(f("asset_view_valuation_date_month", FilterOperator.LESS_THAN, ["2024-01"])),
    ).toEqual({
      member: m,
      operator: "beforeDate",
      values: ["2024-01-01"],
    });

    expect(
      leafOf(
        f("asset_view_valuation_date_month", FilterOperator.IN_BETWEEN, ["2024-01", "2024-03"]),
      ),
    ).toEqual({ member: m, operator: "inDateRange", values: ["2024-01-01", "2024-03-31"] });
  });

  it("按单元格筛选：上游带浏览器时区偏移回传的时间还原成墙上时间（1a-2 终审 C1）", () => {

    const out = toNativeQuery(
      q({
        filters: {
          dimensions: {
            id: "d",
            and: [
              rule("asset_view_valuation_date_raw", FilterOperator.EQUALS, [
                "2024-03-01T08:00:00+08:00",
              ]),
            ],
          },
        },
      }),
      target,
    ).query.filters;
    expect((out as { and: unknown[] }[])[0].and[0]).toEqual({
      member: "asset_view.valuation_date",
      operator: "inDateRange",
      values: ["2024-03-01T00:00:00.000", "2024-03-01T00:00:00.000"],
    });
  });

  it("不支持的定义与未知字段明确报错，不丢弃", () => {

    expect(
      toNativeQuery(q({ tableCalculations: [{ name: "x", displayName: "x", sql: "1" }] }), target)
        .post?.calculations,
    ).toEqual([{ name: "x_c0", sql: "1", whole_column: true }]);
    expect(
      errorName(() => toNativeQuery(q({ additionalMetrics: [{ name: "x" } as never] }), target)),
    ).toBe("NotSupportedError");
    expect(errorName(() => toNativeQuery(q({ metrics: ["asset_view_gone"] }), target))).toBe(
      "FieldNotFoundError",
    );

    const tcFilter = rule("tc", FilterOperator.EQUALS, [1]);
    expect(
      errorName(() =>
        toNativeQuery(q({ filters: { tableCalculations: { id: "t", and: [tcFilter] } } }), target),
      ),
    ).toBe("FieldNotFoundError");
  });

  it("上游随查询带的空筛选组不算用了表计算筛选", () => {
    expect(
      toNativeQuery(q({ filters: { tableCalculations: { id: "t", and: [] } } }), target).query
        .filters,
    ).toEqual([]);
  });
});

describe("totalsQuery", () => {
  it("总计去掉分组，只留度量与维度筛选", () => {
    expect(totalsQuery(q(), target).query).toMatchObject({
      measures: ["asset_view.book_value"],
      dimensions: [],
      timeDimensions: [],
      order: [],
    });
  });
  it("带指标筛选时总计不可算（HAVING 作用在分组上），报 NotSupportedError", () => {
    const withMetricFilter = q({
      filters: {
        metrics: {
          id: "m",
          and: [rule("asset_view_book_value", FilterOperator.GREATER_THAN, [1])],
        },
      },
    });
    expect(errorName(() => totalsQuery(withMetricFilter, target))).toBe("NotSupportedError");
  });
  it("小计按给定维度分组", () => {
    expect(totalsQuery(q(), target, ["asset_view_asset_name"]).query.dimensions).toEqual([
      "asset_view.asset_name",
    ]);
  });
});

describe("日期筛选补全（1b-3）：相对日期按模型发布时区算", () => {

  const shanghai = toCubeExplore({ ...MODEL, timezone: "Asia/Shanghai" }, MODEL.members[0]);
  const at = (
    operator: FilterOperator,
    values: unknown[] | undefined,
    settings?: object,
    fieldId = "asset_view_valuation_date",
  ) =>
    toNativeQuery(
      q({
        filters: {
          dimensions: { id: "g", and: [rule(fieldId, operator, values, { settings } as never)] },
        },
      }),
      shanghai,
    ).query.filters?.[0]?.and?.[0];
  const member = "asset_view.valuation_date";
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-25T02:30:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("过去 / 未来 N 个单位：未完成到此刻，已完成按整周期", () => {
    expect(at(FilterOperator.IN_THE_PAST, [7], { unitOfTime: "days" })).toEqual({
      member,
      operator: "inDateRange",
      values: ["2026-09-18T10:30:00.000", "2026-09-25T10:30:00.000"],
    });
    expect(at(FilterOperator.IN_THE_PAST, [1], { unitOfTime: "months", completed: true })).toEqual({
      member,
      operator: "inDateRange",
      values: ["2026-08-01T00:00:00.000", "2026-08-31T23:59:59.999"],
    });

    expect(
      at(FilterOperator.NOT_IN_THE_PAST, [2], { unitOfTime: "weeks", completed: true }),
    ).toEqual({
      member,
      operator: "notInDateRange",
      values: ["2026-09-07T00:00:00.000", "2026-09-20T23:59:59.999"],
    });
    expect(at(FilterOperator.IN_THE_NEXT, [3], { unitOfTime: "days" })).toEqual({
      member,
      operator: "inDateRange",
      values: ["2026-09-25T10:30:00.000", "2026-09-28T10:30:00.000"],
    });
    expect(
      at(FilterOperator.IN_THE_NEXT, [1], { unitOfTime: "quarters", completed: true }),
    ).toEqual({
      member,
      operator: "inDateRange",
      values: ["2026-10-01T00:00:00.000", "2026-12-31T23:59:59.999"],
    });
  });

  it("本周期 / 非本周期不需要填值", () => {
    expect(at(FilterOperator.IN_THE_CURRENT, [], { unitOfTime: "years" })).toEqual({
      member,
      operator: "inDateRange",
      values: ["2026-01-01T00:00:00.000", "2026-12-31T23:59:59.999"],
    });
    expect(at(FilterOperator.NOT_IN_THE_CURRENT, undefined, { unitOfTime: "weeks" })).toEqual({
      member,
      operator: "notInDateRange",
      values: ["2026-09-21T00:00:00.000", "2026-09-27T23:59:59.999"],
    });
  });

  it("≤ / ≥ 按粒度的终点 / 起点；不等于含空值（与上游一致）；不在区间", () => {
    const month = "asset_view_valuation_date_month";
    expect(at(FilterOperator.LESS_THAN_OR_EQUAL, ["2026-03"], undefined, month)).toEqual({
      member,
      operator: "beforeOrOnDate",
      values: ["2026-03-31T23:59:59.999"],
    });
    expect(at(FilterOperator.GREATER_THAN_OR_EQUAL, ["2026-03"], undefined, month)).toEqual({
      member,
      operator: "afterOrOnDate",
      values: ["2026-03-01"],
    });
    expect(at(FilterOperator.NOT_EQUALS, ["2026-03", "2026-05"], undefined, month)).toEqual({
      or: [
        {
          and: [
            { member, operator: "notInDateRange", values: ["2026-03-01", "2026-03-31"] },
            { member, operator: "notInDateRange", values: ["2026-05-01", "2026-05-31"] },
          ],
        },
        { member, operator: "notSet" },
      ],
    });
    expect(at(FilterOperator.NOT_IN_BETWEEN, ["2026-03", "2026-05"], undefined, month)).toEqual({
      member,
      operator: "notInDateRange",
      values: ["2026-03-01", "2026-05-31"],
    });
  });

  it("字段带粒度时区间按粒度对齐：比较的是截断后的值（1b-3 终审 C1：过去 3 个月不能多出 6 月下旬的残桶）", () => {
    const month = "asset_view_valuation_date_month";

    expect(at(FilterOperator.IN_THE_PAST, [3], { unitOfTime: "months" }, month)).toEqual({
      member,
      operator: "inDateRange",
      values: ["2026-07-01T00:00:00.000", "2026-09-30T23:59:59.999"],
    });
    expect(at(FilterOperator.NOT_IN_THE_PAST, [3], { unitOfTime: "months" }, month)).toEqual({
      member,
      operator: "notInDateRange",
      values: ["2026-07-01T00:00:00.000", "2026-09-30T23:59:59.999"],
    });

    expect(
      at(FilterOperator.IN_THE_PAST, [1], { unitOfTime: "months", completed: true }, month),
    ).toEqual({
      member,
      operator: "inDateRange",
      values: ["2026-08-01T00:00:00.000", "2026-08-31T23:59:59.999"],
    });

    const year = "asset_view_valuation_date_year";
    expect(at(FilterOperator.IN_THE_PAST, [2], { unitOfTime: "days" }, year)).toEqual({
      and: [
        { member, operator: "set" },
        { member, operator: "notSet" },
      ],
    });
    expect(at(FilterOperator.NOT_IN_THE_PAST, [2], { unitOfTime: "days" }, year)).toEqual({
      member,
      operator: "set",
    });
  });

  it("非日期的不在区间；本期至今与毫秒单位明确不支持", () => {
    expect(
      at(FilterOperator.NOT_IN_BETWEEN, ["1", "2"], undefined, "asset_view_book_value"),
    ).toEqual({
      or: [
        { member: "asset_view.book_value", operator: "lt", values: ["1"] },
        { member: "asset_view.book_value", operator: "gt", values: ["2"] },
      ],
    });
    expect(
      errorName(() => at(FilterOperator.IN_PERIOD_TO_DATE, [], { unitOfTime: "months" })),
    ).toBe("NotSupportedError");
    expect(
      errorName(() => at(FilterOperator.IN_THE_PAST, [5], { unitOfTime: "milliseconds" })),
    ).toBe("NotSupportedError");
  });
});
