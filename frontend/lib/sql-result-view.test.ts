import { describe, expect, it } from "vitest";
import type { SqlResult } from "@/lib/contracts.gen";
import { viewSqlRows } from "./sql-result-view";

describe("SQL result grid", () => {
  it("filters and sorts the complete returned set without rounding DECIMAL values", () => {
    const result = {
      columns: [
        { name: "amount", label: "amount", type: "decimal" },
        { name: "group", label: "group", type: "string" },
      ],
      rows: [
        ["9007199254740993.02", "keep"],
        ["9007199254740993.01", "keep"],
        ["9007199254740993.03", "drop"],
      ],
    } as SqlResult;
    expect(
      viewSqlRows(result, [{ column: "group", operator: "eq", values: ["keep"] }], {
        column: "amount",
        descending: true,
      }).map((row) => row[0]),
    ).toEqual(["9007199254740993.02", "9007199254740993.01"]);
  });

  it("excluding values from the checklist keeps rows where the column is empty", () => {

    const result = {
      columns: [{ name: "region", label: "region", type: "string" }],
      rows: [["华东"], [null], ["华南"]],
    } as SqlResult;
    expect(
      viewSqlRows(result, [{ column: "region", operator: "not_in", values: ["华东"] }], null),
    ).toEqual([[null], ["华南"]]);
  });
});
