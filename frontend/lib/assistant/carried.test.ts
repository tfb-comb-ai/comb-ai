import { describe, expect, it } from "vitest";

import { carriedOf } from "./carried";

describe("带来的摘要", () => {
  it("认出标记行，拆出来源和摘要正文", () => {
    const text = `[[carried-summary]]{"session_id":"s1","message_id":"m1","title":"华东分析"}\n要点一\n要点二`;
    expect(carriedOf(text)).toEqual({
      sessionId: "s1",
      messageId: "m1",
      title: "华东分析",
      summary: "要点一\n要点二",
    });
  });
  it("普通的话、坏的 JSON 都不是", () => {
    expect(carriedOf("你好")).toBeNull();
    expect(carriedOf("[[carried-summary]]{坏\n摘要")).toEqual({
      sessionId: null,
      messageId: null,
      title: "",
      summary: "摘要",
    });
  });
});
