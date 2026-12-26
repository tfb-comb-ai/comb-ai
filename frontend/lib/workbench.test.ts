import { describe, expect, it } from "vitest";
import { plotData, appendPage } from "./workbench";
import type { QueryResult } from "./contracts.gen";
const result: QueryResult = {
  columns: [
    { name: "market", type: "string", role: "dimension" },
    { name: "total", type: "decimal", role: "metric" },
  ],
  rows: [["cn", "123.4500"]],
  version: "artifact",
  execution_time_ms: 1,
};
describe("workbench results", () => {
  it("keeps exact source values without aggregating", () => {
    expect(plotData(result, "market", "total")[0]).toMatchObject({
      label: "cn",
      value: 123.45,
      exact: "123.4500",
    });
    expect(result.rows[0][1]).toBe("123.4500");
  });
  it("rejects partial data", () => {
    expect(() => plotData({ ...result, next_cursor: "next" }, "market", "total")).toThrow(/分页/);
  });
  it("rejects unsafe numbers and duplicate categories", () => {
    expect(() =>
      plotData({ ...result, rows: [["cn", "9007199254740993"]] }, "market", "total"),
    ).toThrow();
    expect(() =>
      plotData(
        {
          ...result,
          rows: [
            ["cn", "1"],
            ["cn", "2"],
          ],
        },
        "market",
        "total",
      ),
    ).toThrow(/维度/);
  });
  it("never appends another artifact", () => {
    expect(() => appendPage(result, { ...result, version: "other" })).toThrow(/版本/);
    expect(appendPage(result, result).rows).toHaveLength(2);
  });
});
