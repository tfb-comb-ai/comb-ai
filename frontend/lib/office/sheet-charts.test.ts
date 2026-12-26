import { describe, expect, it } from "vitest";

import { cellRect, type SheetLike } from "./sheet-charts";


const sheet: SheetLike = {
  getMaxRows: () => 100,
  getMaxColumns: () => 26,
  getRange: (row, col) => {
    if (row >= 100 || col >= 26) throw new Error("Range is out of bounds");
    return {
      getCellRect: () => ({ left: 46 + col * 100, top: 20 + row * 20, width: 100, height: 20 }),
    };
  },
  getSheet: () => ({ getSnapshot: () => ({ defaultColumnWidth: 88, defaultRowHeight: 24 }) }),
};

describe("图表锚点的格子位置", () => {
  it("表里的格子照 Univer 给的位置", () => {
    expect(cellRect(sheet, 3, 2)).toEqual({ left: 246, top: 80, width: 100, height: 20 });
  });

  it("锚点在用到的行列之外：不去 getRange 越界的格子（会抛错、让依赖注入漏计数），按默认行高列宽往外推", () => {

    expect(cellRect(sheet, 33, 32)).toEqual({
      left: 46 + 25 * 100 + 100 + 6 * 88,
      top: 20 + 33 * 20,
      width: 88,
      height: 20,
    });
    expect(cellRect(sheet, 101, 0).top).toBe(20 + 99 * 20 + 20 + 24);
  });
});
