import { describe, expect, it } from "vitest";

import { toolStatRows } from "./tool-stats";

describe("toolStatRows：用量页「工具调用」一行一个工具", () => {
  const label = (group: string) => `类:${group}`;
  it("失败率保留一位小数；最常见的两类失败按次数降序", () => {
    const rows = toolStatRows(
      [
        { tool: "make_chart", calls: 26, failures: 7, classes: { unknown_field: 6, other: 1 } },
        { tool: "cube_query", calls: 54, failures: 0, classes: {} },
      ],
      label,
    );
    expect(rows[0]).toEqual({
      tool: "make_chart",
      calls: 26,
      failures: 7,
      rate: "26.9%",
      top: "类:unknown_field 6、类:other 1",
    });
    expect(rows[1]).toMatchObject({ rate: "0.0%", top: "" });
  });
  it("三类以上只列前两类", () => {
    const [row] = toolStatRows(
      [{ tool: "x", calls: 10, failures: 6, classes: { a: 1, b: 3, c: 2 } }],
      label,
    );
    expect(row!.top).toBe("类:b 3、类:c 2");
  });
});
