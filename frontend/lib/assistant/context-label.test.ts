import { describe, expect, it } from "vitest";

import type { ChatContextItem } from "@/lib/assistant.gen";

import { codeOfInstance, contextDisplayLabel } from "./context-label";

const item = (kind: string, label = "x"): ChatContextItem => ({ kind, id: "1", label });

describe("contextDisplayLabel：上下文标签的类型前缀", () => {
  it("语义模型显示成“语义模型”，不再叫“数据集”；数据集才叫“数据集”", () => {
    const semantic = contextDisplayLabel(item("semantic_model", "估值"));
    const dataset = contextDisplayLabel(item("dataset", "估值"));
    expect(semantic.endsWith("·估值") && dataset.endsWith("·估值")).toBe(true);
    expect(semantic).not.toBe(dataset);
    expect(contextDisplayLabel(item("model", "估值"))).toBe(semantic);
  });

  it("视图、数据表、工作流、变更各有自己的前缀，彼此不同", () => {
    const labels = ["view", "table", "workflow", "change", "dataset", "semantic_model"].map((k) =>
      contextDisplayLabel(item(k)),
    );
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("报表、看板、图表、数据应用保持原样；不认识的类型前缀就是类型本身", () => {
    expect(contextDisplayLabel(item("dashboard", "看板甲"))).toContain("看板甲");
    expect(contextDisplayLabel(item("chart", "图甲"))).toContain("图甲");
    expect(contextDisplayLabel(item("graphic", "图"))).toBe(
      contextDisplayLabel(item("report", "图")),
    );
    expect(contextDisplayLabel(item("mystery", "z"))).toBe("mystery·z");
  });
});

describe("页面元素的标签", () => {
  it("显示成“元素：<名字>”，不带 kind 前缀，也不同于别的类型", () => {
    const label = contextDisplayLabel(item("element", "每日互动效率"));
    expect(label).toContain("每日互动效率");
    expect(label).not.toContain("element");
    expect(label).not.toBe(contextDisplayLabel(item("chart", "每日互动效率")));
  });
});

describe("codeOfInstance：页面上的投影编号 → 仓库里的编码", () => {
  it("默认租户生产的编号就是编码，原样返回", () => {
    expect(codeOfInstance("sales")).toBe("sales");
    expect(codeOfInstance("daily_9e2b520c")).toBe("daily_9e2b520c");
  });

  it("带 `__` + 8 位十六进制后缀的去掉后缀", () => {
    expect(codeOfInstance("sales__1a2b3c4d")).toBe("sales");
    expect(codeOfInstance("a__b__0123abcd")).toBe("a__b");
  });

  it("后缀不是 8 位小写十六进制就不动（编码里本来可以有双下划线）", () => {
    expect(codeOfInstance("a__b")).toBe("a__b");
    expect(codeOfInstance("sales__1A2B3C4D")).toBe("sales__1A2B3C4D");
    expect(codeOfInstance("sales__1a2b3c4")).toBe("sales__1a2b3c4");
    expect(codeOfInstance("sales__1a2b3c4d5")).toBe("sales__1a2b3c4d5");
    expect(codeOfInstance("__1a2b3c4d")).toBe("__1a2b3c4d");
  });
});
