import { describe, expect, it } from "vitest";

import { codeFenceMeta } from "./code-fence";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n");

describe("codeFenceMeta：围栏代码块的语言标签、下载扩展名、是否折叠", () => {
  it.each([
    ["python", "py"],
    ["sql", "sql"],
    ["javascript", "js"],
    ["js", "js"],
    ["typescript", "ts"],
    ["bash", "sh"],
    ["shell", "sh"],
    ["json", "json"],
    ["yaml", "yml"],
    ["html", "html"],
    ["markdown", "md"],
    ["mermaid", "mmd"],
    ["svg", "svg"],
  ])("%s → .%s", (lang, extension) => {
    expect(codeFenceMeta(lang, "x").extension).toBe(extension);
  });

  it("空语言当作 text / txt；未知语言扩展名是 txt，标签保留原名", () => {
    expect(codeFenceMeta("", "x")).toMatchObject({ label: "text", extension: "txt" });
    expect(codeFenceMeta("brainfuck", "x")).toMatchObject({ label: "brainfuck", extension: "txt" });
  });

  it("语言名大小写不敏感，标签统一小写", () => {
    expect(codeFenceMeta("Python", "x")).toMatchObject({ label: "python", extension: "py" });
  });

  it("40 行不折叠，41 行折叠；末尾换行不算一行", () => {
    expect(codeFenceMeta("sql", lines(40)).collapsed).toBe(false);
    expect(codeFenceMeta("sql", lines(41)).collapsed).toBe(true);
    expect(codeFenceMeta("sql", lines(40) + "\n").collapsed).toBe(false);
  });
});
