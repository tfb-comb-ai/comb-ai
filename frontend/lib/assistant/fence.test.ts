import { describe, expect, it } from "vitest";
import { classifyFence } from "./fence";

describe("classifyFence：按围栏语言分派呈现", () => {
  it("有预览的语言", () => {
    expect(classifyFence("mermaid", "graph TD; A-->B")).toBe("mermaid");
    expect(classifyFence("mmd", "graph TD; A-->B")).toBe("mermaid");
    expect(classifyFence("svg", "<svg/>")).toBe("svg");
    expect(classifyFence("html", "<p/>")).toBe("html");
    expect(classifyFence("HTML", "<p/>")).toBe("html");
    expect(classifyFence("md", "# x")).toBe("markdown");
    expect(classifyFence("markdown", "# x")).toBe("markdown");
  });

  it("没有绑定查询的图表规格：vega-lite、vega、echarts 一律归到 vega（不渲染）", () => {
    for (const lang of ["vega-lite", "vegalite", "vega", "echarts"])
      expect(classifyFence(lang, "{}")).toBe("vega");
  });

  it("没标语言、或标成 json 的块，内容是带 vega 的 $schema 的 JSON 时也认出来（S8）", () => {
    const spec = JSON.stringify({ $schema: "https://vega.github.io/schema/vega-lite/v5.json" });
    expect(classifyFence(undefined, spec)).toBe("vega");
    expect(classifyFence("", spec)).toBe("vega");
    expect(classifyFence("json", spec)).toBe("vega");
  });

  it("普通 JSON、没标语言的代码、其他语言都是高亮代码", () => {
    expect(classifyFence("json", '{"a": 1}')).toBe("json");
    expect(classifyFence(undefined, '{"a": 1}')).toBe("code");
    expect(classifyFence(undefined, "print(1)")).toBe("code");
    expect(classifyFence("python", "print(1)")).toBe("code");
    expect(classifyFence("sql", "select 1")).toBe("code");
  });

  it("半截 JSON 不会因为解析失败而抛错", () => {
    expect(classifyFence(undefined, '{"$schema": "https://vega.git')).toBe("code");
    expect(classifyFence("json", '{"a":')).toBe("json");
  });
});
