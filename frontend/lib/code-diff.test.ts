import { describe, expect, it } from "vitest";

import { changedChunks, definitionYaml } from "./code-diff";

describe("definitionYaml：对比用的文本", () => {
  it("同一份定义，键序不同也得到同一份文本（否则会出假差异）", () => {
    const a = { name: "销售", tables: [{ id: "a", grain: ["x"] }], description: "d" };
    const b = { description: "d", tables: [{ grain: ["x"], id: "a" }], name: "销售" };
    expect(definitionYaml(a)).toBe(definitionYaml(b));
    expect(definitionYaml(a)).toContain("name: 销售");
  });

  it("长 SQL 不被折行（折行会让一处改动变成几行差异）", () => {
    const sql = "select " + "a_very_long_column_name, ".repeat(10) + "x from t";
    expect(definitionYaml({ sql }).trimEnd().split("\n")).toHaveLength(1);
  });

  it("不是对象 / 不能规整时不抛，退回 JSON 文本", () => {
    expect(definitionYaml(undefined)).toBe("");
    expect(definitionYaml("纯文本")).toBe(JSON.stringify("纯文本"));
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => definitionYaml(cyclic)).not.toThrow();
  });
});

describe("changedChunks：改了几处", () => {
  const text = (...lines: string[]) => lines.join("\n");

  it("相同是 0 处；两边都空是 0 处", () => {
    expect(changedChunks(text("a", "b"), text("a", "b"))).toBe(0);
    expect(changedChunks("", "")).toBe(0);
  });

  it("改一行 1 处；不相邻的两处是 2 处；相邻的改动合成 1 处", () => {
    const base = text("a", "b", "c", "d", "e", "f", "g");
    expect(changedChunks(base, text("a", "B", "c", "d", "e", "f", "g"))).toBe(1);
    expect(changedChunks(base, text("a", "B", "c", "d", "e", "F", "g"))).toBe(2);
    expect(changedChunks(base, text("a", "B", "C", "d", "e", "f", "g"))).toBe(1);
  });

  it("新增整段、删掉整段各算 1 处；从空到有内容是 1 处", () => {
    expect(changedChunks(text("a", "b"), text("a", "b", "c", "d"))).toBe(1);
    expect(changedChunks(text("a", "b", "c"), text("a"))).toBe(1);
    expect(changedChunks("", "新建的内容")).toBe(1);
  });

  it("只差行尾换行不算改动", () => {
    expect(changedChunks("a\nb\n", "a\nb\n")).toBe(0);
  });
});
