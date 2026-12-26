import { describe, expect, it } from "vitest";

import type { NativeQueryResult } from "@/lib/contracts.gen";

import { joinUnmatched, nativeToQueryResult, percentColumns } from "./native-table";

const AMOUNT = "123456789012345678.129";
const annotation = {
  measures: { "v.amount": { title: "金额", shortTitle: "金额", type: "number" } },
  dimensions: {
    "v.region": { title: "区域", type: "string" },
    "v.is_new": { type: "boolean" },
  },
  timeDimensions: { "v.day": { title: "日期", type: "time" } },
};
const base = { release_id: "r", snapshot_set_id: "s" };

describe("nativeToQueryResult：Cube 原生结果转成表格组件吃的结构", () => {
  it("金额字符串逐位保留，不转成数字", () => {
    const result = nativeToQueryResult({
      ...base,
      annotation,
      data: [{ "v.region": "华东", "v.amount": AMOUNT }],
    } as NativeQueryResult);
    expect(result.columns.map((c) => c.name)).toEqual(["v.region", "v.amount"]);
    expect(result.rows).toEqual([["华东", AMOUNT]]);
    expect(typeof result.rows[0][1]).toBe("string");
  });

  it("列的标签、类型、角色取自 annotation", () => {
    const result = nativeToQueryResult({
      ...base,
      annotation,
      data: [{ "v.region": "华东", "v.is_new": true, "v.day": "2026-10-01", "v.amount": "1" }],
    } as NativeQueryResult);
    const by = Object.fromEntries(result.columns.map((c) => [c.name, c]));
    expect(by["v.amount"]).toMatchObject({ label: "金额", type: "decimal", role: "metric" });
    expect(by["v.region"]).toMatchObject({ label: "区域", type: "string", role: "dimension" });
    expect(by["v.is_new"]).toMatchObject({ label: "v.is_new", type: "boolean" });
    expect(by["v.day"]).toMatchObject({ type: "timestamp", role: "dimension" });
  });

  it("零行时列从 annotation 来：维度在前、时间维度其次、度量在后", () => {
    const result = nativeToQueryResult({ ...base, annotation, data: [] } as NativeQueryResult);
    expect(result.rows).toEqual([]);
    expect(result.columns.map((c) => c.name)).toEqual([
      "v.region",
      "v.is_new",
      "v.day",
      "v.amount",
    ]);
  });

  it("缺失的单元格是 null，不是 undefined（表格按列取值）", () => {
    const result = nativeToQueryResult({
      ...base,
      annotation,
      data: [{ "v.region": "华东", "v.amount": "1" }, { "v.region": "华北" }],
    } as NativeQueryResult);
    expect(result.rows[1]).toEqual(["华北", null]);
  });

  it("annotation 缺失或为空时仍然给得出列（成员名当标签，字符串类型）", () => {
    const result = nativeToQueryResult({
      ...base,
      annotation: {},
      data: [{ a: "x" }],
    } as NativeQueryResult);
    expect(result.columns).toEqual([{ name: "a", label: "a", type: "string", role: "dimension" }]);
  });
});

describe("nativeToQueryResult：归因对比的计算列", () => {
  const request = {
    model_id: "m",
    view: "v",
    query: { measures: ["v.x_cur", "v.x_prev"], dimensions: ["v.region"] },
    overlay: {
      measures: [
        { name: "x_cur", label: "本期" },
        { name: "x_prev", label: "对比期" },
      ],
    },
    post: { calculations: [{ name: "x_c0", label: "差值" }, { name: "x_c1" }] },
  };

  it("后处理列不在 annotation 里：按请求里的定义当数值度量，标签取 label，没有 label 回落列名", () => {
    const result = nativeToQueryResult(
      {
        ...base,
        annotation: {
          measures: { "v.x_cur": { type: "number" }, "v.x_prev": { type: "number" } },
          dimensions: { "v.region": { title: "区域", type: "string" } },
        },
        data: [
          { "v.region": "华东", "v.x_cur": "13.5", "v.x_prev": "10.5", x_c0: "3.0", x_c1: "0.2" },
        ],
      } as unknown as NativeQueryResult,
      request,
    );
    const by = Object.fromEntries(result.columns.map((c) => [c.name, c]));
    expect(by["v.x_cur"]).toMatchObject({ label: "本期", role: "metric" });
    expect(by["v.x_prev"]).toMatchObject({ label: "对比期", role: "metric" });
    expect(by.x_c0).toMatchObject({ label: "差值", type: "decimal", role: "metric" });
    expect(by.x_c1).toMatchObject({ label: "x_c1", type: "decimal", role: "metric" });
    expect(by["v.region"]).toMatchObject({ label: "区域", role: "dimension" });
    expect(result.rows).toEqual([["华东", "13.5", "10.5", "3.0", "0.2"]]);
  });

  it("不带请求时行为不变（普通查询）", () => {
    const result = nativeToQueryResult({
      ...base,
      annotation,
      data: [{ "v.region": "华东", x_c0: "1" }],
    } as NativeQueryResult);
    expect(result.columns.find((c) => c.name === "x_c0")).toMatchObject({ type: "string" });
  });
});

describe("percentColumns：表格里按百分比显示的列", () => {
  it("模型里 format 是 percent 的度量，加上归因对比的变化率、贡献占比", () => {
    const result = {
      data: [
        {
          "v.region": "华东",
          "v.rate": "0.0560",
          "v.amount": "12.5",
          x_c0: "3",
          x_c1: "0.05",
          x_c2: "0.4",
        },
      ],
      annotation: {
        measures: {
          "v.rate": { title: "退货率", type: "number", format: "percent" },
          "v.amount": { title: "金额", type: "number", format: "currency" },
        },
        dimensions: { "v.region": { title: "区域", type: "string" } },
      },
    } as unknown as NativeQueryResult;
    const post = { calculations: [{ name: "x_c0" }, { name: "x_c1" }, { name: "x_c2" }] };
    const request = { overlay: { measures: [{ name: "x_cur" }, { name: "x_prev" }] }, post };
    expect([...percentColumns(result, request)].sort()).toEqual(["v.rate", "x_c1", "x_c2"]);
    expect([...percentColumns(result)]).toEqual(["v.rate"]);

    expect([...percentColumns(result, { post })]).toEqual(["v.rate"]);
  });

  it("比率拆解（叠加度量有 x_n1）：只有分母占比按百分比，比率和效应可能是单价、照原数", () => {
    const result = { data: [], annotation: { measures: {} } } as unknown as NativeQueryResult;
    const names = ["x_c10", "x_c12", "x_c15", "x_c17", "x_c20", "x_c21"];
    const request = {
      overlay: {
        measures: [{ name: "x_n1" }, { name: "x_n0" }, { name: "x_d1" }, { name: "x_d0" }],
      },
      post: { calculations: names.map((name) => ({ name })) },
    };
    expect([...percentColumns(result, request)]).toEqual([]);
    const shares = { ...request, post: { calculations: [{ name: "x_c13" }, { name: "x_c14" }] } };
    expect([...percentColumns(result, shares)].sort()).toEqual(["x_c13", "x_c14"]);
  });
});

describe("joinUnmatched：关联查询没关联上的行", () => {
  const stats = (extra: object) =>
    ({
      data: [],
      join_stats: {
        table: "t",
        version: "v1",
        rows: 3,
        matched: 1,
        table_rows: 2,
        unused_keys: 0,
        ...extra,
      },
    }) as unknown as NativeQueryResult;

  it("没有关联或全关联上时不提示", () => {
    expect(joinUnmatched({ data: [] } as unknown as NativeQueryResult)).toBeNull();
    expect(joinUnmatched(stats({ unmatched: 0 }))).toBeNull();
  });

  it("给出个数和例子，多个键用 / 连起来", () => {
    expect(
      joinUnmatched(
        stats({
          unmatched: 2,
          unmatched_examples: [
            { "v.store": "S1", "v.day": "2026-01-01" },
            { "v.store": "S2", "v.day": null },
          ],
        }),
      ),
    ).toEqual({ count: 2, examples: "S1 / 2026-01-01、S2 / " });
  });
});
