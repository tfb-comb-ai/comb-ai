import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatContextItem } from "@/lib/assistant.gen";

import { getContextItems, releaseOnceContext } from "./context-registry";
import { registerSender, sendToChat } from "./composer-bus";

const item = {
  kind: "office",
  id: "f1@2#p3-3",
  label: "纪要 · 第 3 行",
  office: {
    artifact_id: "f1",
    version: 2,
    format: "md",
    text: "x",
    paragraph: 3,
    paragraph_end: 3,
  },
} as unknown as ChatContextItem;

afterEach(() => releaseOnceContext());

describe("选区操作条直接发消息（sendToChat）", () => {
  it("没有看得见的对话视图：不发、不留上下文", () => {
    expect(sendToChat("润色", [item])).toBe(false);
    expect(getContextItems()).toEqual([]);
  });

  it("发出去时这一项随这条消息带上；正在生成发不出去就去掉，不留到下一条", () => {
    const seen: ChatContextItem[][] = [];
    const send = vi.fn((text: string) => {
      seen.push(getContextItems());
      return text !== "忙";
    });
    const off = registerSender(send);
    expect(sendToChat("润色", [item])).toBe(true);
    expect(seen[0]!.map((i) => i.id)).toEqual(["f1@2#p3-3"]);
    releaseOnceContext();
    expect(sendToChat("忙", [item])).toBe(false);
    expect(getContextItems()).toEqual([]);
    off();
    expect(sendToChat("润色", [item])).toBe(false);
  });
});
