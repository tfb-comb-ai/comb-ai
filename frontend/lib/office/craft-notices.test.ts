import { describe, expect, it } from "vitest";

import { craftReport } from "./craft-notices";

const labels = { cfCells: "CF-CELLS", cfX14: "CF-X14", externalLinks: "EXT" };

describe("craftReport", () => {
  it("GridCraft 0.19.1 打开时的三条提示（用户截图里的原文）", () => {
    const text = [
      "conditional formats past 4000000 kept range cells were dropped",
      "",
      "some Excel 2010 conditional format extensions were skipped",
      "",
      "links to external workbooks were kept; they are not followed or refreshed",
    ].join("\n");
    const r = craftReport({ title: "GridCraft", text }, labels);

    expect(r.dropped.map((d) => d.feature)).toEqual(["CF-CELLS", "CF-X14"]);
    expect(r.warnings.map((d) => d.feature)).toEqual(["EXT"]);
    expect(r.dropped[0]!.where).toBe(
      "conditional formats past 4000000 kept range cells were dropped",
    );
  });

  it("信息栏的汇总写法（报错原文）：去掉前缀按第一条认，不把整句英文当一项", () => {
    const r = craftReport(
      {
        text: "3 items in this file were handled differently. First: conditional formats past 4000000 kept range cells were dropped",
      },
      labels,
    );
    expect(r.dropped.map((d) => d.feature)).toEqual(["CF-CELLS"]);
    expect(r.warnings).toEqual([]);
    const one = craftReport(
      {
        text: "1 item in this file was handled differently. First: links to external workbooks were kept; they are not followed or refreshed",
      },
      labels,
    );
    expect(one.warnings.map((d) => d.feature)).toEqual(["EXT"]);
  });

  it("同一类只报一次；认不出的按字面判断", () => {
    const text = [
      'Excel 2010 conditional format extension "iconSet" was skipped',
      'Excel 2010 conditional format extension "dataBar" was partly skipped (only its solid fill is kept)',
      "macros (VBA project) were kept but not executed",
      'sheet "A": hyperlinks past the first 100 cells were dropped',
    ].join("\n");
    const r = craftReport({ text }, labels);
    expect(r.dropped.map((d) => d.feature)).toEqual([
      "CF-X14",
      'sheet "A": hyperlinks past the first 100 cells were dropped',
    ]);
    expect(r.warnings.map((d) => d.feature)).toEqual([
      "macros (VBA project) were kept but not executed",
    ]);
  });

  it("没有提示 / 不是字符串 / 每项不超过 200 字（存进版本的报告有这个上限）", () => {
    expect(craftReport(null, labels)).toEqual({ dropped: [], warnings: [] });
    expect(craftReport({ text: 42 }, labels)).toEqual({ dropped: [], warnings: [] });
    const long = `${"x".repeat(300)} were dropped`;
    const r = craftReport({ text: long }, labels);
    expect(r.dropped[0]!.feature.length).toBe(200);
    expect(r.dropped[0]!.where!.length).toBe(200);
  });
});
