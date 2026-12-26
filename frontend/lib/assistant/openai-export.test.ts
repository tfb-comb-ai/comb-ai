import { describe, expect, it } from "vitest";

import type { ChatMessage } from "./conversation-text";
import { conversationToOpenAI } from "./openai-export";

const at = new Date("2026-11-06T08:30:00Z");

const messages: ChatMessage[] = [
  { role: "user", parts: [{ type: "text", text: "你好" }] },
  { role: "assistant", parts: [{ type: "text", text: "你好，有什么可以帮你？" }] },
  { role: "user", parts: [{ type: "text", text: "上个月各区域的营收？" }] },
  {
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "reasoning", text: "需要先看有哪些模型" },
      { type: "text", text: "我先查一下。" },
      {
        type: "tool-cube_query",
        toolCallId: "call_1",
        state: "output-available",
        input: { model_id: "m", measures: ["v.revenue"] },
        output: { queryId: "call_1", rowCount: 5, truncated: false },
      },
      {
        type: "tool-code_get",
        toolCallId: "call_2",
        state: "output-error",
        input: { kind: "model", code: "nope" },
        errorText: "找不到 model nope",
      },
      { type: "data-steer", data: { id: "s1", text: "只看华东" } },
      { type: "step-start" },
      { type: "tool-code_list", toolCallId: "call_3", state: "input-available", input: {} },
      { type: "text", text: "华东最高，" },
      { type: "tool-continue_writing", toolCallId: "k", state: "output-available" },
      { type: "text", text: "共 100。" },
    ],
  },
];

describe("conversationToOpenAI", () => {
  const out = conversationToOpenAI("区域营收", messages, at);

  it("顶层是标题、导出时间和 messages", () => {
    expect(out.title).toBe("区域营收");
    expect(out.exported_at).toBe("2026-11-06T08:30:00.000Z");
    expect(Object.keys(out)).toEqual(["title", "exported_at", "messages"]);
  });

  it("用户文字、纯文字回复各是一条", () => {
    expect(out.messages.slice(0, 3)).toEqual([
      { role: "user", content: "你好" },
      { role: "assistant", content: "你好，有什么可以帮你？" },
      { role: "user", content: "上个月各区域的营收？" },
    ]);
  });

  it("两次工具调用：文字在前的成为 content、同一批调用在一条消息里，各跟一条 tool 消息（出错的给错误文字）", () => {
    expect(out.messages.slice(3, 6)).toEqual([
      {
        role: "assistant",
        content: "我先查一下。",
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: {
              name: "cube_query",
              arguments: JSON.stringify({ model_id: "m", measures: ["v.revenue"] }),
            },
          },
          {
            id: "call_2",
            type: "function",
            function: {
              name: "code_get",
              arguments: JSON.stringify({ kind: "model", code: "nope" }),
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "call_1",
        content: JSON.stringify({ queryId: "call_1", rowCount: 5, truncated: false }),
      },
      { role: "tool", tool_call_id: "call_2", content: "找不到 model nope" },
    ]);
  });

  it("插话在它的位置变成用户消息；没有结果的调用不导出；接着写的两段接成一条；思考过程不出现", () => {
    expect(out.messages.slice(6)).toEqual([
      { role: "user", content: "只看华东" },
      { role: "assistant", content: "华东最高，共 100。" },
    ]);
    const all = JSON.stringify(out);
    expect(all).not.toContain("需要先看有哪些模型");
    expect(all).not.toContain("call_3");
    expect(all).not.toContain("continue_writing");
  });

  it("没有 content 的工具调用消息 content 为 null；字符串结果原样给", () => {
    const only = conversationToOpenAI(
      "t",
      [
        {
          role: "assistant",
          parts: [
            { type: "tool-a", toolCallId: "x", state: "output-available", output: "纯文字结果" },
            { type: "step-start" },
            { type: "tool-b", toolCallId: "y", state: "output-available", input: undefined },
          ],
        },
      ],
      at,
    ).messages;
    expect(only).toEqual([
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "x", type: "function", function: { name: "a", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "x", content: "纯文字结果" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "y", type: "function", function: { name: "b", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "y", content: "null" },
    ]);
  });

  it("每个 tool_call 都有且只有一条对应的 tool 消息，且紧跟在后面", () => {
    const ids = out.messages.flatMap((m) =>
      m.role === "assistant" && m.tool_calls ? m.tool_calls.map((c) => c.id) : [],
    );
    const replies = out.messages.flatMap((m) => (m.role === "tool" ? [m.tool_call_id] : []));
    expect(replies).toEqual(ids);
  });
});

describe("conversationToOpenAI：附件", () => {
  it("用户消息里的附件写成文件名引用，图片不内嵌；只有附件的消息也导出", () => {
    const out = conversationToOpenAI(
      "t",
      [
        {
          role: "user",
          parts: [
            { type: "text", text: "看图" },
            {
              type: "data-attachment",
              data: {
                id: "a",
                name: "a.png",
                mediaType: "image/png",
                size: 1,
                thumbnail: "data:image/png;base64,QUJD",
              },
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              type: "data-attachment",
              data: { id: "b", name: "b.pdf", mediaType: "application/pdf", size: 1 },
            },
          ],
        },
      ],
      at,
    );
    expect(out.messages).toEqual([
      { role: "user", content: "看图\n\n[附件：a.png]" },
      { role: "user", content: "[附件：b.pdf]" },
    ]);
  });
});
