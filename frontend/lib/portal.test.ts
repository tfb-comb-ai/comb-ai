import { describe, expect, it } from "vitest";

import type { PortalNode } from "@/lib/contracts.gen";
import { buildTree, countItems, planMove, stepSibling } from "@/lib/portal";

const node = (
  id: string,
  parent: string | null,
  position: number,
  kind: "section" | "item" = "section",
): PortalNode =>
  ({
    id,
    space_id: "s",
    parent_id: parent,
    kind,
    position,
    title: id,
    note: "",
    own_title: id,
    ref: kind === "item" ? { type: "report", file_id: `f-${id}` } : null,
    audience: null,
    revision: 3,
    created_at: "2026-11-22T00:00:00Z",
  }) as PortalNode;




const flat = [
  node("b", null, 1),
  node("a", null, 0),
  node("ia", "a", 1, "item"),
  node("a1", "a", 0),
  node("a1x", "a1", 0),
  node("i1", "a1", 1, "item"),
];

describe("报表中心的树", () => {
  it("按位置组树、记深度、数报表", () => {
    const tree = buildTree(flat);
    expect(tree.map((n) => n.id)).toEqual(["a", "b"]);
    expect(tree[0].children.map((n) => n.id)).toEqual(["a1", "ia"]);
    expect(tree[0].children[0].children[0].depth).toBe(3);
    expect(countItems(tree[0])).toBe(2);
  });

  it("上一份 / 下一份到头绕回，只有一份时没有", () => {
    const list = [{ id: "x" }, { id: "y" }, { id: "z" }];
    expect(stepSibling(list, "z", 1)).toBe("x");
    expect(stepSibling(list, "x", -1)).toBe("z");
    expect(stepSibling([{ id: "x" }], "x", 1)).toBeNull();
  });

  it("拖动：挪到自己下面、报表放根上、栏目超过三层都不发", () => {
    expect(planMove(flat, "a", "a1x", 0)).toBeNull();
    expect(planMove(flat, "ia", null, 0)).toBeNull();

    expect(planMove(flat, "b", "a1", 0)).toEqual({
      parent_id: "a1",
      position: 0,
      expected_revision: 3,
    });

    expect(planMove(flat, "a1", "b", 0)).not.toBeNull();
    expect(planMove(flat, "a", "b", 0)).toBeNull();
  });

  it("同一父节点里往后挪，目标位置扣掉自己；原地不动不发", () => {
    expect(planMove(flat, "a", null, 2)).toEqual({
      parent_id: null,
      position: 1,
      expected_revision: 3,
    });
    expect(planMove(flat, "a", null, 0)).toBeNull();
  });
});
