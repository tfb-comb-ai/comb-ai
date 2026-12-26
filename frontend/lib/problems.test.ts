import { describe, expect, it } from "vitest";

import type { CodeProblem } from "./contracts.gen";
import { groupProblems, problemHint, problemHref, problemsByResource } from "./problems";

const problem = (kind: CodeProblem["kind"], code: string, field: string): CodeProblem => ({
  kind,
  code,
  name: `${code} 名`,
  error_type: "metric",
  location: "指标",
  field,
  message: `指标「${field}」在模型里找不到`,
  severity: "error",
});

const LIST = [
  problem("chart", "a", "x"),
  problem("chart", "a", "y"),
  problem("dashboard", "board", "z"),
  problem("model", "fin", "t"),
];

describe("问题清单：分组与筛选", () => {
  it("按资源分组，保持服务端的顺序", () => {
    const groups = groupProblems(LIST);
    expect(groups.map((g) => [g.kind, g.code, g.problems.length])).toEqual([
      ["chart", "a", 2],
      ["dashboard", "board", 1],
      ["model", "fin", 1],
    ]);
    expect(groups[0].name).toBe("a 名");
  });

  it("只看报表 / 只看模型与数据集", () => {
    expect(groupProblems(LIST, "reports").map((g) => g.code)).toEqual(["a", "board"]);
    expect(groupProblems(LIST, "models").map((g) => g.code)).toEqual(["fin"]);
  });

  it("没有问题时是空的", () => {
    expect(groupProblems([])).toEqual([]);
  });
});

describe("问题清单：打开的地方", () => {
  it("模型、数据集去编辑页", () => {
    expect(problemHref("model", "fin")).toBe("/models/edit?id=fin");
    expect(problemHref("dataset", "sales")).toBe("/admin/collections/edit?id=sales");
  });

  it("报表按报表编号在报表库打开，编号还没算出来先回报表库", () => {
    expect(problemHref("chart", "a", "rid")).toBe("/reports?file=rid");
    expect(problemHref("chart", "a")).toBe("/reports");
  });

  it("别的种类去代码页", () => {
    expect(problemHref("workflow", "w")).toBe("/code");
  });
});

describe("问题清单：报表库的红点", () => {
  it("按 kind:code 对上；同一份报表的问题归在一起", () => {
    const map = problemsByResource(LIST);
    expect(map.get("chart:a")?.length).toBe(2);
    expect(map.get("dashboard:board")?.length).toBe(1);
    expect(map.get("chart:board")).toBeUndefined();
    expect(problemsByResource(undefined).size).toBe(0);
  });
  it("悬停写第一条问题、共几处、检查的是哪一版线上", () => {
    const hint = problemHint(LIST.slice(0, 2), "c0ffee1234567890", "刚刚");
    expect(hint.split("\n")[0]).toBe("指标「x」在模型里找不到");
    expect(hint).toContain("c0ffee1");
    expect(hint).toContain("刚刚");
    expect(problemHint(LIST.slice(0, 1), null, "刚刚")).toBe("指标「x」在模型里找不到");
  });
});
