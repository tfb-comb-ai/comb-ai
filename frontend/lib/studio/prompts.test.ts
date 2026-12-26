import { describe, expect, it } from "vitest";

import { fillTemplate, greetingOf, templateSlots, viewQuestions } from "./prompts";

describe("问候语", () => {
  it("按小时分段", () => {
    expect([0, 4, 5, 10, 11, 12, 13, 17, 18, 23].map(greetingOf)).toEqual([
      "night",
      "night",
      "morning",
      "morning",
      "noon",
      "noon",
      "afternoon",
      "afternoon",
      "evening",
      "evening",
    ]);
  });
});

describe("提问模板的参数", () => {
  const body = "${3:-上月}「${1:-销售额}」按${2:-区域}排名";

  it("按序号列出参数位，提示取自 args（去掉方括号），默认值取自正文", () => {
    expect(templateSlots(body, "指标 [维度] [时间]")).toEqual([
      { index: 1, hint: "指标", fallback: "销售额" },
      { index: 2, hint: "维度", fallback: "区域" },
      { index: 3, hint: "时间", fallback: "上月" },
    ]);
  });

  it("没写默认值的 $N、$@ 也算参数位；没有参数位的模板是空清单", () => {
    expect(templateSlots("对比 $1 和 $2，重点看 ${1:-收入}")).toEqual([
      { index: 1, hint: "", fallback: "收入" },
      { index: 2, hint: "", fallback: "" },
    ]);
    expect(templateSlots("总结 $@").map((s) => s.index)).toEqual([1]);
    expect(templateSlots("介绍一下有哪些模型")).toEqual([]);
  });

  it("展开：填了的用填的，空着的用默认值", () => {
    expect(fillTemplate(body, { 1: "毛利", 2: " " })).toBe("上月「毛利」按区域排名");
    expect(fillTemplate(body, {})).toBe("上月「销售额」按区域排名");
  });
});

describe("视图的「试着问」", () => {
  const make = {
    trend: (v: string, m: string) => `trend:${v}:${m}`,
    top: (d: string, m: string) => `top:${d}:${m}`,
    definition: (m: string) => `def:${m}`,
  };

  it("有时间维度问趋势、有分类维度问排行、再问口径", () => {
    expect(
      viewQuestions(
        {
          label: "订单",
          measures: [{ label: "金额" }],
          dimensions: [
            { label: "日期", type: "time" },
            { label: "区域", type: "string" },
          ],
        },
        make,
      ),
    ).toEqual(["trend:订单:金额", "top:区域:金额", "def:金额"]);
  });

  it("没有度量就不给", () => {
    expect(viewQuestions({ label: "x", measures: [], dimensions: [] }, make)).toEqual([]);
  });
});
