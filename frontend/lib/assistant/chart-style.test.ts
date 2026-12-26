import { describe, expect, it } from "vitest";

import cases from "./chart-style.cases.json";
import {
  parseChartStyle,
  serializeChartStyle,
  seriesKind,
  withChart,
  withSeries,
} from "./chart-style";

describe("图表细节（data-chart-style）：只认放行的几项、数夹在范围里", () => {
  for (const item of cases.parse)
    it(`读：${item.in.slice(0, 40) || "空"}`, () => {
      expect(parseChartStyle(item.in)).toEqual(item.out);
    });

  it("改一个系列的一项、去掉一项；全去掉就不写这个属性", () => {
    let style = withSeries({}, 1, { lineType: "dashed", lineWidth: 3 });
    expect(serializeChartStyle(style)).toBe(
      '{"series":[null,{"lineType":"dashed","lineWidth":3}]}',
    );
    style = withSeries(style, 1, { lineType: undefined });
    expect(parseChartStyle(serializeChartStyle(style))).toEqual({
      series: [null, { lineWidth: 3 }],
    });
    style = withSeries(style, 1, { lineWidth: undefined });
    expect(serializeChartStyle(style)).toBe("");
  });

  it("整张图的两项：只出整数刻度、环形内圈", () => {
    expect(serializeChartStyle(withChart({}, { yInteger: true, innerRadius: 200 }))).toBe(
      '{"yInteger":true,"innerRadius":90}',
    );
  });

  it("面板按系列画法给线 / 柱的细节：改过系列类型的按改过的", () => {
    expect(seriesKind("trend", undefined)).toEqual({ line: true, bar: false });
    expect(seriesKind("trend", "bar")).toEqual({ line: false, bar: true });
    expect(seriesKind("combo", undefined)).toEqual({ line: true, bar: true });
    expect(seriesKind("scatter", undefined)).toEqual({ line: false, bar: false });
  });
});
