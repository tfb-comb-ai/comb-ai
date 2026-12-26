import { describe, expect, it } from "vitest";

import { defaultLabelPosition, defaultSeriesType } from "./chart-style";
import { enumLabel, panelHint } from "./enum-labels";

const FORMAT = {
  name: "format",
  type: "enum",
  label: "数字格式",
  enum: ["amount", "number", "integer", "currency", "percent", "auto"],
};
const UNITS = {
  name: "units",
  type: "enum",
  label: "显示单位",
  enum: ["auto", "none", "wan", "yi", "thousand", "million"],
};

describe("枚举取值的界面文字（不露参数表里的英文键名）", () => {
  it("同一个键在不同参数里意思不同：先按参数找，再按取值找；不认识的照原样", () => {
    expect(enumLabel("format", "percent")).toBe("百分比");
    expect(enumLabel("format", "amount")).toBe("金额");
    expect(enumLabel("units", "none")).toBe("不换单位");
    expect(enumLabel("legend", "none")).toBe("不显示");
    expect(enumLabel("week-start", "1")).toBe("周一");
    expect(enumLabel("x", "something")).toBe("something");
  });
  it("日期范围的新精度、快捷项和“截止到当前”都有中文", () => {
    expect(enumLabel("precision", "quarter")).toBe("按季度");
    expect(enumLabel("precision", "month")).toBe("按月");
    expect(enumLabel("precision", "hour")).toBe("到小时");
    expect(enumLabel("default", "thisQuarter")).toBe("本季度");
    expect(enumLabel("default", "lastQuarter")).toBe("上季度");
    expect(enumLabel("default", "lastYear")).toBe("去年");
    expect(enumLabel("default", "last3m")).toBe("近 3 个月");
    expect(enumLabel("default", "last6m")).toBe("近 6 个月");
    expect(enumLabel("default", "last12m")).toBe("近 12 个月");
    expect(enumLabel("to-date", "today")).toBe("截止到今天");
    expect(enumLabel("to-date", "now")).toBe("截止到此刻");
    expect(enumLabel("to-date", "off")).toBe("整个周期");
  });
  it("说明文字里的键名换成界面文字：format=currency、amount / currency、auto", () => {
    const props = [FORMAT, UNITS];
    expect(
      panelHint(
        {
          name: "currency",
          type: "string",
          description: "format=currency 时用：三位大写币种代码（CNY、USD、EUR…）",
        },
        props,
      ),
    ).toBe("数字格式为货币 时用：三位大写币种代码（CNY、USD、EUR…）");
    const decimals = panelHint(
      {
        name: "decimals",
        type: "number",
        description: "0–6；不写时 amount / currency 两位、number / integer 零位、auto 最多两位",
      },
      props,
    )!;
    expect(decimals).toBe("0–6；不写时 金额 / 货币 两位、数字 / 整数 零位、自动 最多两位");
    expect(decimals).not.toMatch(/[a-z]{3,}/);

    expect(
      panelHint(
        {
          name: "axis-color",
          type: "string",
          description: "颜色写 #RRGGBB 或风格变量 var(--sz-…)",
        },
        props,
      ),
    ).toBe("颜色写 #RRGGBB 或风格变量 var(--sz-…)");
  });
});

describe("没写时组件实际怎么画（面板直接显示，不写“照组件原来的”）", () => {
  it("系列类型：趋势图是折线、柱图是柱、线柱组合先柱后线、帕累托柱 + 线", () => {
    expect(defaultSeriesType("trend", 0, {})).toBe("line");
    expect(defaultSeriesType("bar", 2, {})).toBe("bar");
    expect(defaultSeriesType("combo", 0, { bars: "v.a,v.b" })).toBe("bar");
    expect(defaultSeriesType("combo", 2, { bars: "v.a,v.b" })).toBe("line");
    expect(defaultSeriesType("pareto", 1, {})).toBe("line");
    expect(defaultSeriesType("donut", 0, {})).toBeNull();
  });
  it("数值标签位置：环形图外侧、横向柱图右侧、其余上方", () => {
    expect(defaultLabelPosition("donut", {})).toBe("outside");
    expect(defaultLabelPosition("bar", { horizontal: "true" })).toBe("right");
    expect(defaultLabelPosition("trend", {})).toBe("top");
  });
});
