import { describe, expect, it } from "vitest";

import type { SheetSource } from "./ai/sources";
import { addOfficeNote, locateTarget, officeNotesMessage, rangeBox, sourcesAt } from "./notes";

const xl = (sheet: string, range: string) => ({ format: "xlsx" as const, sheet, range, text: "" });

describe("Office 批注清单", () => {
  it("同一处不重复，编号沿用", () => {
    let n = 0;
    const a = addOfficeNote([], xl("S", "A1:B2"), () => ++n);
    const b = addOfficeNote(a.notes, xl("S", "A1:B2"), () => ++n);
    expect(b.notes).toHaveLength(1);
    expect(b.id).toBe(a.id);
  });

  it("消息：编号、位置、选中的文字、意见", () => {
    const notes = [
      { id: 1, sel: xl("销售", "B2:D9"), text: "改成万元" },
      {
        id: 2,
        sel: { format: "docx" as const, paragraph: 3, paragraphEnd: 3, text: "第二季度\n回顾" },
        text: "精简",
      },
    ];
    const msg = officeNotesMessage(notes, "按批注改：");
    expect(msg.split("\n")[0]).toBe("按批注改：");
    expect(msg).toContain("1. 〈销售!B2:D9〉：改成万元");
    expect(msg).toContain("「第二季度 回顾」：精简");
  });

  it("定位：表名带引号转义", () => {
    expect(locateTarget(xl("A'b", "C3"))).toEqual({
      action: "select",
      target: { range: "'A''b'!C3" },
    });
  });
});

describe("选区碰到的来源区域", () => {
  const src = (sheet: string, range: string) =>
    ({ sheet, range, query_id: "q", header: true, request: null, at: "" }) as SheetSource;
  it("rangeBox 认单格、区域、整列、$", () => {
    expect(rangeBox("$B$2:D9")).toEqual([2, 2, 9, 4]);
    expect(rangeBox("C5")).toEqual([5, 3, 5, 3]);
    expect(rangeBox("C:C")).toEqual([1, 3, Infinity, 3]);
    expect(rangeBox("!!")).toBeNull();
  });
  it("同表相交才算", () => {
    const sources = [src("S", "B2:D9"), src("T", "A1:Z99")];
    expect(sourcesAt(sources, xl("S", "D9:F12"))).toEqual([sources[0]]);
    expect(sourcesAt(sources, xl("S", "E1:F12"))).toEqual([]);
    expect(sourcesAt(sources, xl("S", "C:C"))).toEqual([sources[0]]);
  });
});
