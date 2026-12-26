import { describe, expect, it } from "vitest";

import { compareDecimalStrings, sortQueryRows } from "./query-table";

describe("assistant query table sorting", () => {
  it("compares exact decimal strings without Number precision loss", () => {
    expect(compareDecimalStrings("100000000000000000.01", "99.99")).toBe(1);
    expect(compareDecimalStrings("1.20", "1.2")).toBe(0);
    expect(compareDecimalStrings("-2", "-10")).toBe(1);
  });

  it("sorts numeric rows stably and puts empty values last", () => {
    const rows = [["10"], ["2"], [""], ["2"]];
    expect(sortQueryRows(rows, 0, "decimal", "zh-CN", "asc")).toEqual([["2"], ["2"], ["10"], [""]]);
    expect(sortQueryRows(rows, 0, "decimal", "zh-CN", "desc")).toEqual([
      ["10"],
      ["2"],
      ["2"],
      [""],
    ]);
  });

  it("uses locale-aware ordering for labels", () => {
    expect(sortQueryRows([["华北"], ["华东"]], 0, "string", "zh-CN", "asc")).toEqual([
      ["华北"],
      ["华东"],
    ]);
  });
});
