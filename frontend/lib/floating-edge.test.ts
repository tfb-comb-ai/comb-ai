import { describe, expect, it } from "vitest";

import { floatingEdge } from "./floating-edge";

const box = (x: number, y: number, width = 200, height = 100) => ({ x, y, width, height });

describe("表和表之间的线挂在表的边框上（几张表连同一张表，箭头叠在一起分不清）", () => {
  it("左右排开：从左表右边框中点出、进右表左边框中点", () => {
    const edge = floatingEdge(box(0, 0), box(400, 0));
    expect([edge.sx, edge.sy, edge.tx, edge.ty]).toEqual([200, 50, 400, 50]);
    expect([edge.sourcePosition, edge.targetPosition]).toEqual(["right", "left"]);
  });

  it("上下排开：从上表下边框出、进下表上边框", () => {
    const edge = floatingEdge(box(0, 0), box(0, 300));
    expect([edge.sy, edge.ty]).toEqual([100, 300]);
    expect([edge.sourcePosition, edge.targetPosition]).toEqual(["bottom", "top"]);
  });

  it("两张表从不同方向连到同一张表：落在它边框上不同的点，不叠在一起", () => {
    const hub = box(400, 200);
    const fromLeft = floatingEdge(box(0, 200), hub);
    const fromAbove = floatingEdge(box(400, -200), hub);
    expect([fromLeft.tx, fromLeft.ty]).not.toEqual([fromAbove.tx, fromAbove.ty]);
  });

  it("同一对表之间多条线：按序号往两边错开", () => {
    const a = floatingEdge(box(0, 0), box(400, 0), 0);
    const b = floatingEdge(box(0, 0), box(400, 0), 14);
    expect(b.sy - a.sy).toBe(14);
    expect(b.ty - a.ty).toBe(14);
  });
});
