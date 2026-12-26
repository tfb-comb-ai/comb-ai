import { describe, expect, it } from "vitest";

import type { ColumnCondition } from "./contracts.gen";
import { nextSort, rowsQuery, valuesQuery, withFilter } from "./preview-grid";

const cond = (column: string): ColumnCondition => ({ column, operator: "in", values: ["a"] });

describe("rowsQuery", () => {
  it("只有页码和每页行数时不带排序和筛选", () => {
    expect(rowsQuery(2, 500, null, []).toString()).toBe("page=2&page_size=500");
  });

  it("排序和筛选发给后端（筛选是 JSON）", () => {
    const query = rowsQuery(1, 200, { column: "noi_ytd", descending: true }, [cond("park")]);
    expect(query.get("sort")).toBe("noi_ytd");
    expect(query.get("direction")).toBe("desc");
    expect(JSON.parse(query.get("filters")!)).toEqual([cond("park")]);
  });
});

it("valuesQuery 带搜索词和上限", () => {
  const query = valuesQuery("park", "21 2");
  expect(Object.fromEntries(query)).toEqual({ column: "park", search: "21 2", limit: "200" });
});

it("点表头：升 → 降 → 不排；换列从升序开始", () => {
  const asc = nextSort(null, "a");
  expect(asc).toEqual({ column: "a", descending: false });
  const desc = nextSort(asc, "a");
  expect(desc).toEqual({ column: "a", descending: true });
  expect(nextSort(desc, "a")).toBeNull();
  expect(nextSort(desc, "b")).toEqual({ column: "b", descending: false });
});

it("withFilter 一列一个条件，空 = 去掉", () => {
  const a = cond("a");
  const b = cond("b");
  expect(withFilter([a, b], "a", null)).toEqual([b]);
  const replaced: ColumnCondition = { ...a, values: ["z"] };
  expect(withFilter([a, b], "a", replaced)).toEqual([b, replaced]);
});
