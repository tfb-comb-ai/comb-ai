import { describe, expect, it } from "vitest";

import { askAnswerText, askInput } from "./ask";

describe("askAnswerText：询问卡片的回答拼成一条用户消息", () => {
  const q = "按哪个口径？";
  it("单选、多选", () => {
    expect(askAnswerText(q, ["账面价值"], "")).toBe("按哪个口径？ → 账面价值");
    expect(askAnswerText(q, ["账面价值", "公允价值"], "")).toBe(
      "按哪个口径？ → 账面价值、公允价值",
    );
  });
  it("“其它”自填：去掉首尾空白，可与选项并存", () => {
    expect(askAnswerText(q, [], "  自定义口径 ")).toBe("按哪个口径？ → 自定义口径");
    expect(askAnswerText(q, ["账面价值"], "再加成本")).toBe("按哪个口径？ → 账面价值、再加成本");
  });
  it("什么都没选就没有可发的内容", () => {
    expect(askAnswerText(q, [], "   ")).toBeNull();
  });
});

describe("askInput：工具入参还在流式输出时可能不完整", () => {
  it("缺问题或选项就不是一张完整的卡片", () => {
    expect(askInput(undefined)).toBeNull();
    expect(askInput({ question: "问" })).toBeNull();
    expect(askInput({ question: "问", options: ["甲"] })).toBeNull();
  });
  it("默认单选、允许自填", () => {
    expect(askInput({ question: "问", options: ["甲", "乙"] })).toEqual({
      question: "问",
      options: ["甲", "乙"],
      multiple: false,
      allowOther: true,
      recommended: null,
    });
    expect(
      askInput({ question: "问", options: ["甲", "乙"], multiple: true, allow_other: false }),
    ).toMatchObject({ multiple: true, allowOther: false });
  });
  it("推荐项：工具参数从 1 数，换成下标；不是整数、越界都当没有", () => {
    const base = { question: "问", options: ["甲", "乙", "丙"] };
    expect(askInput({ ...base, recommended: 2 })?.recommended).toBe(1);
    expect(askInput({ ...base, recommended: 0 })?.recommended).toBeNull();
    expect(askInput({ ...base, recommended: 4 })?.recommended).toBeNull();
    expect(askInput({ ...base, recommended: "2" })?.recommended).toBeNull();
  });
});
