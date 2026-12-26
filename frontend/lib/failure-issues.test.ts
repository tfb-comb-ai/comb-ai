import { describe, expect, it } from "vitest";

import type { CodeFailureIssue } from "./contracts.gen";
import { groupFailureIssues } from "./failure-issues";

const model = (path: string[], message: string, views: string[] = []): CodeFailureIssue => ({
  resource_kind: "model",
  resource_code: "finance",
  resource_name: "财务",
  path,
  code: "unknown_column",
  message,
  severity: "error",
  views,
});

describe("失败问题：按资源 → 位置 → 问题分组", () => {
  it("模型：同一张表的成员归到一起，带上在用它的视图", () => {
    const groups = groupFailureIssues([
      model(["cubes", "orders", "dimensions", "name"], "维度 name 的列没了", ["revenue"]),
      model(["cubes", "customers", "measures", "n"], "度量 n 的列没了"),
      model(["cubes", "orders", "measures", "total"], "度量 total 的列没了", ["revenue", "board"]),
    ]);
    expect(groups).toHaveLength(1);
    const [group] = groups;
    expect([group.resourceKind, group.resourceCode, group.resourceName, group.count]).toEqual([
      "model",
      "finance",
      "财务",
      3,
    ]);
    expect(group.sections.map((s) => [s.kind, s.name, s.entries.length])).toEqual([
      ["cube", "orders", 2],
      ["cube", "customers", 1],
    ]);
    expect(group.sections[0].entries[0]).toMatchObject({
      memberKind: "dimension",
      member: "name",
      views: ["revenue"],
      code: "unknown_column",
    });
    expect(group.sections[0].entries[1]).toMatchObject({
      memberKind: "measure",
      member: "total",
      views: ["revenue", "board"],
    });
  });

  it("视图和表分开，表在前；视图里的深层位置留在 where", () => {
    const [group] = groupFailureIssues([
      model(["views", "revenue", "cubes", "orders"], "路径不对"),
      model(["cubes", "orders", "segments", "paid"], "分段没了列"),
      model(["views", "revenue"], "视图没有度量"),
    ]);
    expect(group.sections.map((s) => [s.kind, s.name])).toEqual([
      ["cube", "orders"],
      ["view", "revenue"],
    ]);
    expect(group.sections[0].entries[0]).toMatchObject({ memberKind: "segment", member: "paid" });
    expect(group.sections[1].entries.map((e) => e.where)).toEqual(["cubes.orders", ""]);
  });

  it("表级问题（没有成员）也挂在表下面", () => {
    const [group] = groupFailureIssues([model(["cubes", "orders"], "主键对不上")]);
    expect(group.sections).toEqual([
      {
        kind: "cube",
        name: "orders",
        entries: [expect.objectContaining({ message: "主键对不上", where: "" })],
      },
    ]);
    expect(group.sections[0].entries[0].memberKind).toBeUndefined();
  });

  it("文件级问题按文件；不同资源各一组，保持出现顺序", () => {
    const groups = groupFailureIssues([
      {
        resource_kind: "dataset",
        resource_code: "sales",
        path: ["sales/shuzi.yaml"],
        message: "SQL 有错",
      },
      model(["cubes", "orders", "dimensions", "id"], "x"),
      {
        resource_kind: "dataset",
        resource_code: "sales",
        path: ["sales/orders.sql"],
        message: "语法",
      },
    ]);
    expect(groups.map((g) => [g.resourceKind, g.count])).toEqual([
      ["dataset", 2],
      ["model", 1],
    ]);
    expect(groups[0].sections.map((s) => [s.kind, s.name])).toEqual([
      ["file", "sales/shuzi.yaml"],
      ["file", "sales/orders.sql"],
    ]);
    expect(groups[0].resourceName).toBe("");
  });

  it("认不出位置的放进 other，不丢", () => {
    const [group] = groupFailureIssues([
      { resource_kind: "model", resource_code: "m", path: [], message: "引擎编译失败" },
      { resource_kind: "model", resource_code: "m", path: ["joins", "a"], message: "关联错" },
    ]);
    expect(group.sections.map((s) => [s.kind, s.name])).toEqual([
      ["other", ""],
      ["other", "joins / a"],
    ]);
  });

  it("没有问题就是空", () => {
    expect(groupFailureIssues([])).toEqual([]);
  });
});
