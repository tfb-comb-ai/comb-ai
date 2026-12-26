import { describe, expect, it } from "vitest";
import { iframeSnippet, parentOrigin } from "./report-access";

describe("报表分享嵌入的辅助函数", () => {
  it("iframe 代码：标题里的引号转义，不会截断属性", () => {
    const code = iframeSnippet("https://bi.example.com/embed?t=emb_x", 'A"B');
    expect(code).toContain('src="https://bi.example.com/embed?t=emb_x"');
    expect(code).toContain('title="A&quot;B"');
    expect(code.startsWith("<iframe ") && code.endsWith("</iframe>")).toBe(true);
  });
  it("不在 iframe 里时没有父页面来源", () => {
    expect(parentOrigin()).toBe("");
  });
});
