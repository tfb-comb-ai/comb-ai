import { describe, expect, it } from "vitest";

import { mergeServerMeta, type DisplayMessage } from "./branches";
import { costText, trimDecimal } from "./usage";

describe("费用的显示", () => {
  it("十进制字符串去掉末尾多余的 0，不经浮点", () => {
    expect(trimDecimal("0.012300")).toBe("0.0123");
    expect(trimDecimal("2.000000")).toBe("2");
    expect(trimDecimal("12345678901234.000001")).toBe("12345678901234.000001");
  });
  it("没有费用就不显示（平台没配单价时不编一个）", () => {
    expect(costText({ cost: "0.012300", currency: "CNY" })).toBe("0.0123 CNY");
    expect(costText({ input_tokens: 1 })).toBeNull();
    expect(costText(null)).toBeNull();
  });
});

describe("一轮结束后从服务端补元数据", () => {
  it("按 id 把用量和用到的记忆补到界面上的消息上，别的字段不动", () => {
    const live = [
      {
        id: "u1",
        role: "user" as const,
        parts: [],
        metadata: { siblings: ["u1"], status: "complete" as const },
      },
      {
        id: "a1",
        role: "assistant" as const,
        parts: [{ type: "text" as const, text: "答" }],
        metadata: { siblings: ["a1"], status: "complete" as const, model: "深思" },
      },
    ];
    const server = [
      {
        id: "a1",
        parent_id: "u1",
        role: "assistant" as const,
        parts: [],
        status: "complete" as const,
        created_at: "",
        usage: { input_tokens: 9 },
        memories: [{ id: "m", version: 1, title: "口径", how: "bound" as const }],
      },
      {
        id: "a2",
        parent_id: "a1",
        role: "assistant" as const,
        parts: [],
        status: "complete" as const,
        created_at: "",
      },
    ];
    const merged = mergeServerMeta(live as DisplayMessage[], server);
    expect(merged[1]!.metadata).toMatchObject({ model: "深思", usage: { input_tokens: 9 } });
    expect(merged[1]!.metadata?.memories?.[0]?.title).toBe("口径");
    expect(merged[1]!.parts).toBe(live[1]!.parts);
    expect(merged[0]).toBe(live[0]);
  });
});
