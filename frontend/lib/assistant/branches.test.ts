import { describe, expect, it } from "vitest";

import type { MessageOut } from "@/lib/assistant.gen";
import { toDisplayMessages } from "./branches";

const row = (
  id: string,
  role: "user" | "assistant",
  text: string,
  extra: Partial<MessageOut> = {},
): MessageOut => ({
  id,
  parent_id: null,
  role,
  parts: text ? [{ type: "text", text }] : [],
  status: "complete",
  created_at: "2026-10-18T00:00:00Z",
  siblings: [id],
  ...extra,
});

describe("toDisplayMessages：库里的行 → 界面上的消息", () => {
  it("同一轮连续的助手行（工具调用一行、文字一行）合成一条，id 与兄弟取第一行", () => {
    const messages = toDisplayMessages([
      row("u1", "user", "问", { siblings: ["u1", "u2"] }),
      row("a1", "assistant", "", {
        parts: [{ type: "tool-cube_query", toolCallId: "c1", state: "output-available" }],
        siblings: ["a1", "a9"],
      }),
      row("a2", "assistant", "答", { siblings: ["a2"] }),
    ]);
    expect(messages.map((m) => [m.id, m.role])).toEqual([
      ["u1", "user"],
      ["a1", "assistant"],
    ]);
    expect(messages[1]!.parts.map((p) => p.type)).toEqual(["tool-cube_query", "text"]);
    expect(messages[0]!.metadata?.siblings).toEqual(["u1", "u2"]);
    expect(messages[1]!.metadata?.siblings).toEqual(["a1", "a9"]);
  });

  it("用到的记忆（记在一轮的第一行上）跟着合并后的消息走", () => {
    const used = { id: "m1", version: 2, title: "销售口径", how: "bound" as const };
    const messages = toDisplayMessages([
      row("u1", "user", "问"),
      row("a1", "assistant", "", {
        parts: [{ type: "tool-code_get", toolCallId: "c1", state: "output-available" }],
        memories: [used],
      }),
      row("a2", "assistant", "答"),
    ]);
    expect(messages[1]!.metadata?.memories).toEqual([used]);
    expect(
      toDisplayMessages([row("a3", "assistant", "答")])[0]!.metadata?.memories,
    ).toBeUndefined();
  });

  it("每轮实际用的大模型编号跟着合并后的消息走", () => {
    const messages = toDisplayMessages([
      row("u1", "user", "问"),
      row("a1", "assistant", "", {
        parts: [{ type: "tool-code_get", toolCallId: "c1", state: "output-available" }],
        llm_model: "快模型",
        llm_model_id: "7",
      }),
      row("a2", "assistant", "答"),
    ]);
    expect([messages[1]!.metadata?.model, messages[1]!.metadata?.modelId]).toEqual(["快模型", "7"]);
  });

  it("两轮之间的用户消息把助手行隔开，不会跨轮合并", () => {
    const messages = toDisplayMessages([
      row("u1", "user", "问一"),
      row("a1", "assistant", "答一"),
      row("u2", "user", "问二"),
      row("a2", "assistant", "答二"),
    ]);
    expect(messages.map((m) => m.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  it("没有内容的助手行（比如一开始就被中断的）不显示，状态保留给后续行", () => {
    const messages = toDisplayMessages([
      row("u1", "user", "问"),
      row("a1", "assistant", "", { status: "interrupted" }),
    ]);
    expect(messages.map((m) => m.id)).toEqual(["u1"]);
  });

  it("出错 / 被中断的状态跟着合并后的消息走（以最后一行为准）", () => {
    const messages = toDisplayMessages([
      row("u1", "user", "问"),
      row("a1", "assistant", "半截", { status: "interrupted" }),
    ]);
    expect(messages[1]!.metadata?.status).toBe("interrupted");
  });
});

describe("toDisplayMessages：反馈跟着被评的那一行", () => {
  const rated = {
    rating: "down" as const,
    reason: "wrong_number" as const,
    comment: "差了一位",
    updated_at: "2026-10-21T00:00:00Z",
  };

  it("一轮合成一条后，反馈取第一行的（评价永远打在第一行上），后面的行不会盖掉它", () => {
    const messages = toDisplayMessages([
      row("u1", "user", "问"),
      row("a1", "assistant", "", {
        parts: [{ type: "tool-cube_query", toolCallId: "c1", state: "output-available" }],
        feedback: rated,
      }),
      row("a2", "assistant", "答"),
    ]);
    expect(messages[1]!.metadata?.feedback).toEqual(rated);
  });

  it("没人评过的消息没有 feedback 字段（用户消息也没有）", () => {
    const [user, assistant] = toDisplayMessages([
      row("u1", "user", "问"),
      row("a1", "assistant", "答"),
    ]);
    expect(user!.metadata && "feedback" in user!.metadata).toBe(false);
    expect(assistant!.metadata && "feedback" in assistant!.metadata).toBe(false);
  });
});
