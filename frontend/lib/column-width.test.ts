import { describe, expect, it } from "vitest";

import { displayWidth, fitColumnWidth } from "./column-width";

describe("显示宽度", () => {
  it("中文算两格", () => {

    expect(displayWidth("维度值")).toBe(6);
    expect("维度值".length).toBe(3);
  });

  it("中英混排各算各的", () => {
    expect(displayWidth("维度值 0")).toBe(8);
  });

  it("全角标点也算两格", () => {
    expect(displayWidth("（全选）")).toBe(8);
  });

  it("纯 ASCII 就是字符数", () => {
    expect(displayWidth("fact_apm_valuation")).toBe(18);
  });
});

describe("按内容估列宽", () => {
  it("短列不会被撑宽，但要留得下表头的排序和筛选图标", () => {
    expect(fitColumnWidth("id", [1, 2, 3])).toBe(8);
  });

  it("按最宽的那个值走", () => {
    const width = fitColumnWidth("amount", ["1", "12345678901234567890.123456"]);
    expect(width).toBe(28);
  });

  it("中文列按双宽算，不会算窄一半", () => {
    expect(fitColumnWidth("x", ["维度值 0"])).toBeGreaterThanOrEqual(9);
  });

  it("超长备注列被上限截住，不会把别的列挤出屏幕", () => {
    expect(fitColumnWidth("note", ["超长备注文本".repeat(40)])).toBe(40);
  });

  it("只看前若干行——一列几万行不值当为定个宽度全量扫一遍", () => {
    const rows = [...Array(1000).fill("a"), "超级长的值".repeat(20)];
    expect(fitColumnWidth("c", rows, { sample: 10 })).toBe(8);
  });

  it("空列也给得出宽度", () => {
    expect(fitColumnWidth("c", [null, undefined, ""])).toBe(8);
  });
});
