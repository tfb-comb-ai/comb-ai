import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { checkPackage, columnLetter, xlsxOf } from "./blank";

describe("新建的表格", () => {
  it("值从 A1 起逐行写：数字是数字，文字是文字（以 = 开头也不当公式），空的不写", async () => {
    const bytes = await xlsxOf("销售 & 明细", [
      ["区域", "金额"],
      ["华东", 565503.71],
      ["=1+1", null],
    ]);
    await checkPackage(bytes, "xlsx");
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file("xl/workbook.xml")!.async("string")).toContain('name="销售 &amp; 明细"');
    const sheet = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheet).toContain('<c r="B2"><v>565503.71</v></c>');
    expect(sheet).toContain(
      '<c r="A3" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>',
    );
    expect(sheet).not.toContain("<f>");
    expect(sheet).not.toContain('r="B3"');
    await expect(checkPackage(bytes, "pptx")).rejects.toThrow("ppt/presentation.xml");
  });

  it("列字母", () => {
    expect([0, 25, 26, 27, 701, 702].map(columnLetter)).toEqual([
      "A",
      "Z",
      "AA",
      "AB",
      "ZZ",
      "AAA",
    ]);
  });
});
