import { describe, expect, it } from "vitest";

import { canRedo, canUndo, listChanges, MAX_STEPS, moveTo, record, start } from "./undo-history";

describe("撤销历史", () => {
  it("记一步、撤销、重做；撤销后再改就丢掉重做那一支", () => {
    let h = start({ n: 0 }, "打开时", 1);
    expect(canUndo(h)).toBe(false);
    h = record(h, { n: 1 }, "改成 1", 2);
    h = record(h, { n: 2 }, "改成 2", 3);
    expect(h.index).toBe(2);
    h = moveTo(h, h.index - 1);
    expect(h.steps[h.index].value).toEqual({ n: 1 });
    expect(canRedo(h)).toBe(true);
    h = record(h, { n: 9 }, "改成 9", 4);
    expect(h.steps.map((s) => s.label)).toEqual(["打开时", "改成 1", "改成 9"]);
    expect(canRedo(h)).toBe(false);
  });

  it("和当前一步一样就不记", () => {
    const h = record(start({ n: 1 }, "打开时"), { n: 1 }, "没变");
    expect(h.steps).toHaveLength(1);
  });

  it("从动作列表跳到任意一步，越界的夹住", () => {
    let h = start("a", "a");
    for (const v of ["b", "c", "d"]) h = record(h, v, v);
    expect(moveTo(h, 1).steps[1].value).toBe("b");
    expect(moveTo(h, 1).index).toBe(1);
    expect(moveTo(h, -5).index).toBe(0);
    expect(moveTo(h, 99).index).toBe(3);
  });

  it(`最多留 ${MAX_STEPS} 步，丢最早的`, () => {
    let h = start(0, "0");
    for (let i = 1; i <= MAX_STEPS + 10; i++) h = record(h, i, String(i));
    expect(h.steps).toHaveLength(MAX_STEPS);
    expect(h.steps[0].value).toBe(11);
    expect(h.index).toBe(MAX_STEPS - 1);
  });
});

describe("按名字比较两份清单", () => {
  it("分出新增、删除、修改", () => {
    const before = [
      { name: "a", x: 1 },
      { name: "b", x: 1 },
      { name: "c", x: 1 },
    ];
    const after = [
      { name: "a", x: 1 },
      { name: "c", x: 2 },
      { name: "d", x: 1 },
    ];
    expect(listChanges(before, after, (item) => item.name)).toEqual({
      added: ["d"],
      removed: ["b"],
      changed: ["c"],
    });
  });
});
