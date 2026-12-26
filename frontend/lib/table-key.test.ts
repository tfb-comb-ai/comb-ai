import { describe, expect, it } from "vitest";
import { incrementalAllowed, toggleKey } from "./table-key";

const spec = {
  primary_key: [] as string[],
  columns: [
    { column: "id", type: "string" as const, nullable: true },
    { column: "v", type: "string" as const, nullable: true },
  ],
};

describe("toggleKey", () => {
  it("勾主键时这一列变成不可空，别的列不动", () => {
    const next = toggleKey(spec, "id", true);
    expect(next.primary_key).toEqual(["id"]);
    expect(next.columns.map((c) => c.nullable)).toEqual([false, true]);
  });
  it("取消勾选恢复可空", () => {
    const next = toggleKey(toggleKey(spec, "id", true), "id", false);
    expect(next.primary_key).toEqual([]);
    expect(next.columns[0].nullable).toBe(true);
  });
  it("重复勾同一列不重复加", () => {
    expect(toggleKey(toggleKey(spec, "id", true), "id", true).primary_key).toEqual(["id"]);
  });
});

describe("incrementalAllowed", () => {
  it("没有主键不能增量", () => {
    expect(incrementalAllowed([])).toBe(false);
    expect(incrementalAllowed(undefined)).toBe(false);
    expect(incrementalAllowed(["id"])).toBe(true);
  });
});
