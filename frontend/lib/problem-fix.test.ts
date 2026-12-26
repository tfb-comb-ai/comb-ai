import { describe, expect, it } from "vitest";

import type { CodeProblem } from "./contracts.gen";
import {
  canFix,
  exploreParts,
  fieldOptions,
  findModel,
  fixRename,
  sameReferences,
} from "./problem-fix";


const problem = (over: Partial<CodeProblem> = {}): CodeProblem =>
  ({
    kind: "chart",
    code: "alpha",
    name: "甲",
    error_type: "metric",
    location: "指标",
    field: "revenue_amount",
    message: "",
    explore: "finance__revenue",
    ...over,
  }) as CodeProblem;

describe("canFix", () => {
  it("图表 / 看板里找不到的字段能修；模型整个不在、数据应用、没记 explore 的不能", () => {
    expect(canFix(problem())).toBe(true);
    expect(canFix(problem({ kind: "dashboard", error_type: "filter" }))).toBe(true);
    expect(canFix(problem({ error_type: "model", field: null }))).toBe(false);
    expect(canFix(problem({ kind: "perspective" }))).toBe(false);
    expect(canFix(problem({ explore: null }))).toBe(false);
  });
});

describe("sameReferences", () => {
  it("同一个 explore、同一个字段的报表，去重，自己排第一", () => {
    const all = [
      problem({ code: "beta", name: "乙" }),
      problem(),
      problem({ code: "beta", name: "乙", error_type: "sorting" }),
      problem({ code: "gamma", field: "revenue_other" }),
      problem({ code: "delta", explore: "other__revenue" }),
      problem({ kind: "dashboard", code: "board", name: "看板", error_type: "filter" }),
    ];
    expect(sameReferences(all, problem()).map((t) => `${t.kind}:${t.code}`)).toEqual([
      "chart:alpha",
      "chart:beta",
      "dashboard:board",
    ]);
  });
});

describe("fieldOptions", () => {
  const model = {
    members: [
      {
        name: "revenue",
        title: "",
        description: "",
        localizations: {},
        dimensions: [
          { name: "region", label: "地区", type: "string" },
          { name: "day", label: "日期", type: "time" },
        ],
        measures: [{ name: "sales", label: "销售金额", type: "number" }],
      },
    ],
  } as never;

  it("按 `{视图}_{成员}` 拼编号，带显示名", () => {
    expect(fieldOptions(model, "revenue", "revenue_amount")).toEqual([
      { id: "revenue_region", label: "地区", type: "dimension" },
      { id: "revenue_day", label: "日期", type: "dimension" },
      { id: "revenue_sales", label: "销售金额", type: "metric" },
    ]);
  });
  it("找不到的是某个粒度：时间维度选项带上同一个粒度", () => {
    expect(fieldOptions(model, "revenue", "revenue_created_month")[1].id).toBe("revenue_day_month");
  });
  it("视图不在：没有可选的", () => {
    expect(fieldOptions(model, "nope", "nope_x")).toEqual([]);
  });
});

it("explore 拆开、改名项、按编码找模型（实例编号带后缀）", () => {
  expect(exploreParts("finance__revenue")).toEqual({ model: "finance", view: "revenue" });
  expect(fixRename(problem(), "revenue_sales")).toEqual({
    explore: "finance__revenue",
    type: "field",
    from: "revenue_amount",
    to: "revenue_sales",
  });
  expect(findModel([{ id: "x" }, { id: "finance__0a1b2c3d" }], "finance", "s1")?.id).toBe(
    "finance__0a1b2c3d",
  );

  const both = [
    { id: "finance", space_id: "other" },
    { id: "finance__9f8e7d6c", space_id: "s1" },
  ];
  expect(findModel(both, "finance", "s1")?.id).toBe("finance__9f8e7d6c");
  expect(findModel(both, "finance", "other")?.id).toBe("finance");
});

it("previewFix：改了的留前后两份和基线，没变化的标出来，读不到 / 报错的记原因", async () => {
  const docs: Record<string, { definition: unknown; files: Record<string, string> }> = {
    "chart/a": { definition: { f: "v_x" }, files: { "a/chart.yaml": "1" } },
    "chart/b": { definition: { f: "v_y" }, files: { "b/chart.yaml": "2" } },
    "chart/c": { definition: { f: "boom" }, files: {} },
  };
  const { previewFix } = await import("./problem-fix");
  const result = await previewFix(
    ["a", "b", "c", "d"].map((code) => ({ kind: "chart", code, name: code })),
    { explore: "m__v", type: "field", from: "v_x", to: "v_z" },
    async (kind, code) => docs[`${kind}/${code}`] ?? null,
    async (_kind, definition, [r]) =>
      definition.f === "boom"
        ? { definition, changed: false, error: "坏了" }
        : definition.f === r.from
          ? { definition: { f: r.to }, changed: true }
          : { definition, changed: false },
  );
  expect(result.map((p) => [p.target.code, p.changed, p.error ?? ""])).toEqual([
    ["a", true, ""],
    ["b", false, ""],
    ["c", false, "坏了"],
    ["d", false, "读不到这份报表"],
  ]);
  expect(result[0]).toMatchObject({
    before: { f: "v_x" },
    after: { f: "v_z" },
    base: { "a/chart.yaml": "1" },
  });
});
