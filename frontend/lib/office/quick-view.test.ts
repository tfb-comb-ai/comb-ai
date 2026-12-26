import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { stripFormulas } from "./quick-view";

const sheet = `<worksheet><sheetData><row r="1"><c r="A1"><f>SUM(B:B)</f><v>3</v></c><c r="B1" t="str"><f t="shared" ref="B1:B2" si="0">A1&amp;"x"</f><v>3x</v></c></row><row r="2"><c r="B2" t="str"><f t="shared" si="0"/><v>4x</v></c></row></sheetData><font/><filters/><extLst><x14:cf><xm:f>A1&gt;0</xm:f></x14:cf></extLst></worksheet>`;
const pack = () =>
  zipSync({
    "xl/worksheets/sheet1.xml": strToU8(sheet),
    "xl/workbook.xml": strToU8("<workbook/>"),
  });

describe("快速查看：去掉公式、留下算好的结果", () => {
  it("公式（含共享公式）去掉，结果 <v>、<font>、条件格式里的 <xm:f> 都在，别的文件原样", () => {
    const out = unzipSync(stripFormulas(pack(), 3)!);
    const xml = strFromU8(out["xl/worksheets/sheet1.xml"]!);
    expect(xml).not.toMatch(/<f[ >/]/);
    expect(xml).toContain("<v>3</v>");
    expect(xml).toContain("<v>4x</v>");
    expect(xml).toContain("<font/><filters/>");
    expect(xml).toContain("<xm:f>A1&gt;0</xm:f>");
    expect(strFromU8(out["xl/workbook.xml"]!)).toBe("<workbook/>");
  });

  it("公式不多就不做（直接开原件够快）", () => {
    expect(stripFormulas(pack(), 4)).toBeNull();
  });
});
