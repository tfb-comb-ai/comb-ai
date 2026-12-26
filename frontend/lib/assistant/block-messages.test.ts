import { describe, expect, it } from "vitest";
import { blockRepairMessage, redrawMessage } from "./block-messages";

describe("发回给助手的话", () => {
  it("重画：带上原规格，并指明要用 cube_query 取数再 make_chart", () => {
    const text = redrawMessage('{"mark":"bar"}');
    expect(text).toContain('{"mark":"bar"}');
    expect(text).toContain("cube_query");
    expect(text).toContain("make_chart");
  });

  it("修复：带上语言和错误原文", () => {
    const text = blockRepairMessage("mermaid", "Parse error on line 2");
    expect(text).toContain("mermaid");
    expect(text).toContain("Parse error on line 2");
    expect(blockRepairMessage("", "x")).toContain("代码");
  });
});
