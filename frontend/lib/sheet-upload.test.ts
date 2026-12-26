import { describe, expect, it } from "vitest";

import { defaultUse, splitSheets, wantsOnline, wantsTable } from "./sheet-upload";

const f = (name: string) => new File(["x"], name);

describe("上传表格先问用途", () => {
  it("只问能转成数据表的表格，其余照旧、顺序不变", () => {
    const { sheets, rest } = splitSheets(
      ["a.xlsx", "b.pdf", "c.CSV", "d.docx", "e.xls", "f.xlsm", "g.png"].map(f),
    );
    expect(sheets.map((x) => x.name)).toEqual(["a.xlsx", "c.CSV", "f.xlsm"]);
    expect(rest.map((x) => x.name)).toEqual(["b.pdf", "d.docx", "e.xls", "g.png"]);
  });

  it("默认在线表格；全是 CSV 默认转为数据表", () => {
    expect(defaultUse(["a.xlsx"])).toBe("online");
    expect(defaultUse(["a.xlsx", "b.csv"])).toBe("online");
    expect(defaultUse(["b.csv", "c.CSV "])).toBe("table");
    expect(defaultUse([])).toBe("online");
  });

  it("两个都要 = 两样都做", () => {
    expect([wantsOnline("online"), wantsTable("online")]).toEqual([true, false]);
    expect([wantsOnline("table"), wantsTable("table")]).toEqual([false, true]);
    expect([wantsOnline("both"), wantsTable("both")]).toEqual([true, true]);
  });
});
