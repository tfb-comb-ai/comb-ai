import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("Tailwind 4 组件样式覆盖", () => {
  it("表格要求 p-0 时应去掉 CardContent 默认的变量内边距", () => {
    expect(cn("px-(--card-spacing)", "p-0")).toBe("p-0");
  });
  it("表格卡片要求 py-0 时应去掉默认的上下留白", () => {
    expect(cn("py-(--card-spacing)", "py-0")).toBe("py-0");
  });
  it("布局覆盖后仍保留不冲突的颜色与响应式规则", () => {
    expect(cn("bg-card px-(--card-spacing) md:px-6", "p-0")).toBe("bg-card md:px-6 p-0");
  });
});
