import { describe, expect, it } from "vitest";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { toCubeExplore } from "../cube/explore";
import { MODEL } from "../cube/model.test.fixture";
import { toNativeQuery } from "../cube/query";
import { filtersFromNative } from "./filters-from-native";
import { fromNative } from "./from-native";

const target = toCubeExplore(MODEL, MODEL.members[0]!, "zh-CN");
type Group = { id: string; and?: unknown[]; or?: unknown[] };
const rule = (fieldId: string, operator: string, values?: unknown[]) => ({
  id: expect.any(String),
  target: { fieldId },
  operator,
  ...(values ? { values } : {}),
});

describe("filtersFromNative：能还原的筛选带进“在探索中打开”，还原不了的丢掉并计数", () => {
  it("维度筛选进 dimensions 组，度量筛选进 metrics 组；顶层数组是“且”", () => {
    const { filters, dropped } = filtersFromNative(
      [
        { member: "asset_view.asset_name", operator: "equals", values: ["甲"] },
        { member: "asset_view.book_value", operator: "gt", values: ["100"] },
      ],
      target,
    );
    expect(dropped).toBe(0);
    expect((filters.dimensions as Group).and).toEqual([
      rule("asset_view_asset_name", "equals", ["甲"]),
    ]);
    expect((filters.metrics as Group).and).toEqual([
      rule("asset_view_book_value", "greaterThan", ["100"]),
    ]);
  });

  it("set / notSet 是“非空 / 为空”，不带值", () => {
    const { filters } = filtersFromNative(
      [
        { member: "asset_view.asset_name", operator: "set" },
        { member: "asset_view.asset_name", operator: "notSet" },
      ],
      target,
    );
    expect((filters.dimensions as Group).and).toEqual([
      rule("asset_view_asset_name", "notNull"),
      rule("asset_view_asset_name", "isNull"),
    ]);
  });

  it("or / and 嵌套保留结构", () => {
    const { filters, dropped } = filtersFromNative(
      [
        {
          or: [
            { member: "asset_view.asset_name", operator: "contains", values: ["楼"] },
            { member: "asset_view.asset_name", operator: "startsWith", values: ["A"] },
          ],
        },
      ],
      target,
    );
    expect(dropped).toBe(0);
    const [nested] = (filters.dimensions as Group).and as Group[];
    expect(nested!.or).toEqual([
      rule("asset_view_asset_name", "include", ["楼"]),
      rule("asset_view_asset_name", "startsWith", ["A"]),
    ]);
  });

  it("日期区间：用日粒度的字段，值取到日", () => {
    const { filters } = filtersFromNative(
      [
        {
          member: "asset_view.valuation_date",
          operator: "inDateRange",
          values: ["2026-01-01T00:00:00.000", "2026-01-31T23:59:59.999"],
        },
      ],
      target,
    );
    expect((filters.dimensions as Group).and).toEqual([
      rule("asset_view_valuation_date_day", "inBetween", ["2026-01-01", "2026-01-31"]),
    ]);
  });

  it("不认识的运算符和不在模型里的成员：丢掉并计数，其余照常", () => {
    const { filters, dropped } = filtersFromNative(
      [
        { member: "asset_view.asset_name", operator: "weird", values: ["x"] },
        { member: "asset_view.nope", operator: "equals", values: ["x"] },
        { member: "asset_view.asset_name", operator: "equals", values: ["乙"] },
      ],
      target,
    );
    expect(dropped).toBe(2);
    expect((filters.dimensions as Group).and).toEqual([
      rule("asset_view_asset_name", "equals", ["乙"]),
    ]);
  });

  it("没有任何筛选：空对象，不丢", () => {
    expect(filtersFromNative([], target)).toEqual({ filters: {}, dropped: 0 });
  });

  it("往返：还原后的筛选再编回 Native，与原来相同（非日期的常见运算符）", () => {
    const original = [
      { member: "asset_view.asset_name", operator: "equals", values: ["甲"] },
      { member: "asset_view.asset_name", operator: "contains", values: ["楼"] },
      { member: "asset_view.asset_count", operator: "gte", values: ["3"] },
    ];
    const request = {
      model_id: "valuation",
      view: "asset_view",
      query: {
        dimensions: ["asset_view.asset_name"],
        measures: ["asset_view.asset_count"],
        filters: original,
        limit: 10,
      },
    } as unknown as NativeQueryRequest;
    const { metricQuery } = fromNative(request, target);
    const { filters } = filtersFromNative(original, target);
    const back = toNativeQuery({ ...metricQuery, filters }, target);

    const flat = (list: unknown[]): string[] =>
      list
        .flatMap((x) =>
          (x as { and?: unknown[] }).and
            ? flat((x as { and: unknown[] }).and)
            : [JSON.stringify(x)],
        )
        .sort();
    expect(flat((back.query as { filters: unknown[] }).filters)).toEqual(flat(original));
  });
});
