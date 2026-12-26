import { describe, expect, it } from "vitest";

import {
  HELP_TEXT,
  helpLanguage,
  measureExamples,
  referenceForms,
  sqlSnippets,
} from "./semantic-measure-help";

describe("度量写法提示（中英文）", () => {
  it("每条函数说明、每个例子中英文都写了", () => {
    for (const language of ["zh", "en"] as const) {
      for (const snippet of sqlSnippets(language))
        expect(snippet.detail && snippet.info).toBeTruthy();
      for (const example of measureExamples(language)) {
        expect(example.title && example.note).toBeTruthy();
        expect(Object.keys(example.patch).length).toBeGreaterThan(0);
      }
    }
  });

  it("引用写法：每种都有推荐写法，能写两种的把另一种也列出来；和帮助文档的推荐一致", () => {
    for (const language of ["zh", "en"] as const) {
      const forms = referenceForms(language);
      expect(forms.map((f) => f.recommended)).toEqual([
        '{CUBE}."amount"',
        "{amount_sum}",
        "{customers.count}",
        '{customers}."level"',
      ]);
      expect(forms.map((f) => f.alternative ?? "")).toEqual([
        "{CUBE}.amount",
        "{CUBE.amount_sum}",
        "",
        "{customers}.level",
      ]);
      for (const form of forms) expect(form.what).toBeTruthy();
      expect(HELP_TEXT.naming[language]).toMatch(/rows_/);
    }
  });

  it("照 Cube 度量参考：各种算法、组合写法和参数都有例子", () => {
    const patches = measureExamples("zh").map((example) => example.patch);
    const types = new Set(patches.map((patch) => patch.type).filter(Boolean));
    for (const type of [
      "count",
      "count_distinct",
      "count_distinct_approx",
      "sum",
      "avg",
      "max",
      "number",
      "string",
      "time",
      "boolean",
      "number_agg",
      "rank",
    ])
      expect(types, type).toContain(type);
    for (const key of [
      "filters",
      "format",
      "currency",
      "drill_members",
      "rolling_window",
      "time_shift",
      "multi_stage",
      "grain",
      "filter",
      "case",
      "order_by",
      "public",
    ])
      expect(
        patches.some((patch) => key in patch),
        key,
      ).toBe(true);
  });

  it("用了安全发布范围之外的参数，标出发布要平台管理员", () => {
    const admin = Object.fromEntries(
      measureExamples("zh").map((example) => [example.title, example.admin]),
    );
    expect(admin["对一列求和"]).toBe(false);
    expect(admin["筛选条件"]).toBe(false);
    expect(admin["下钻字段"]).toBe(false);
    expect(admin["累计 / 滚动窗口"]).toBe(true);
    expect(admin["同比 / 环比"]).toBe(true);
    expect(admin["货币单位"]).toBe(true);
    expect(admin["按维度取值换算法"]).toBe(true);
  });

  it("界面是中文用中文，其他语言一律英文", () => {
    expect(helpLanguage("zh-CN")).toBe("zh");
    expect(helpLanguage("ja")).toBe("en");
  });

  it("维度的表达式不能聚合：不提示 SUM / COUNT 这些", () => {
    const labels = sqlSnippets("zh", false).map((s) => s.label);
    expect(labels).not.toContain("SUM");
    expect(labels).toContain("CASE WHEN");
  });
});
