import { describe, expect, it } from "vitest";

import type { CodeConflictItem, CodeStaleResource } from "./contracts.gen";
import { canApply, groupConflicts, staleSummary } from "./code-sync";

const stale = (name: string, at: string, by = "李四"): CodeStaleResource => ({
  kind: "dashboard",
  code: name,
  name,
  status: "modified",
  changed_by: "u2",
  changed_by_name: by,
  changed_at: at,
  also_edited: false,
});
const conflict = (over: Partial<CodeConflictItem> = {}): CodeConflictItem => ({
  key: "board/dashboard.yaml::tiles/x",
  kind: "dashboard",
  code: "board",
  name: "总览",
  path: "board/dashboard.yaml",
  label: "tiles › x",
  type: "value",
  mine: "1",
  latest: "2",
  ...over,
});

describe("staleSummary：横幅上写几项、谁改的", () => {
  it("最多两个名字，其余按总数折叠；谁 = 最近更新的那位", () => {
    const summary = staleSummary([
      stale("甲", "2026-10-22T10:00:00Z", "张三"),
      stale("乙", "2026-10-22T12:00:00Z", "李四"),
      stale("丙", "2026-10-22T11:00:00Z", "王五"),
    ]);
    expect(summary).toEqual({ names: ["甲", "乙"], more: 1, who: "李四" });
  });
  it("没有过期的：空", () => {
    expect(staleSummary([])).toEqual({ names: [], more: 0, who: null });
    expect(staleSummary(undefined)).toEqual({ names: [], more: 0, who: null });
  });
});

describe("groupConflicts：按资源分组，保持原来的顺序", () => {
  it("同一个资源的冲突项放一起，资源按首次出现的顺序", () => {
    const items = [
      conflict({ key: "a::1", code: "a", name: "甲" }),
      conflict({ key: "b::1", code: "b", name: "乙" }),
      conflict({ key: "a::2", code: "a", name: "甲" }),
    ];
    const groups = groupConflicts(items);
    expect(groups.map((g) => g.resource.code)).toEqual(["a", "b"]);
    expect(groups[0].items.map((i) => i.key)).toEqual(["a::1", "a::2"]);
  });
  it("同编码不同种类的是两个资源", () => {
    const groups = groupConflicts([
      conflict({ key: "k1", kind: "chart", code: "x" }),
      conflict({ key: "k2", kind: "dataset", code: "x" }),
    ]);
    expect(groups).toHaveLength(2);
  });
});

describe("canApply：每一处都选了才能应用", () => {
  const items = [conflict({ key: "k1" }), conflict({ key: "k2" })];
  it("缺一个都不行，多出来的选择不算", () => {
    expect(canApply(items, {})).toBe(false);
    expect(canApply(items, { k1: "mine" })).toBe(false);
    expect(canApply(items, { k1: "mine", k2: "latest", other: "mine" })).toBe(true);
  });
  it("没有冲突项就没什么可选的", () => {
    expect(canApply([], {})).toBe(true);
  });
});
