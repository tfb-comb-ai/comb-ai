import type { UIMessage } from "ai";
import { Chat } from "@ai-sdk/react";
import { describe, expect, it, vi } from "vitest";

import { buildChatBody, createAssistantTransport } from "./transport";

const msg = (id: string, role: UIMessage["role"], text: string, extra = {}): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
  ...extra,
});
const opts = {
  sessionId: () => "11111111-1111-1111-1111-111111111111",
  context: () => [{ kind: "model", id: "valuation", label: "估值" }],
  locale: () => "zh-CN",
};

describe("buildChatBody：只发最后一条用户消息，历史由服务端持有", () => {
  it("多条历史里只带最后一条 user 消息，附会话 id、上下文、语言", () => {
    const body = buildChatBody(
      [msg("1", "user", "第一问"), msg("2", "assistant", "答"), msg("3", "user", "第二问")],
      opts,
    );
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]).toEqual({
      id: "3",
      role: "user",
      parts: [{ type: "text", text: "第二问" }],
    });
    expect(body).toMatchObject({
      id: "11111111-1111-1111-1111-111111111111",
      trigger: "submit-message",
      context: [{ kind: "model", id: "valuation", label: "估值" }],
      locale: "zh-CN",
    });
  });

  it("只带 id、role、parts：消息上的 metadata 等多余字段不外发", () => {
    const body = buildChatBody([msg("3", "user", "问", { metadata: { secret: 1 } })], opts);
    expect(Object.keys(body.messages[0]).sort()).toEqual(["id", "parts", "role"]);
  });

  it("附件部件只发编号：名字、缩略图由服务端按库里的行重建，不必把 data: 缩略图再传一遍", () => {
    const parts = [
      { type: "text", text: "看图" },
      {
        type: "data-attachment",
        data: { id: "a1", name: "a.png", mediaType: "image/png", size: 9, thumbnail: "data:x" },
      },
    ] as UIMessage["parts"];
    const body = buildChatBody([{ id: "3", role: "user", parts }], opts);
    expect(body.messages[0]!.parts).toEqual([
      { type: "text", text: "看图" },
      { type: "data-attachment", data: { id: "a1" } },
    ]);
  });

  it("最后一条不是用户消息就报错，而不是悄悄发出去", () => {
    expect(() =>
      buildChatBody([msg("1", "user", "问"), msg("2", "assistant", "答")], opts),
    ).toThrow();
  });
});

describe("buildChatBody：编辑与重新生成也只传消息 id，不传历史", () => {
  it("重新生成：从最后一条用户消息重来，不带 messages", () => {
    const body = buildChatBody([msg("u1", "user", "问"), msg("a1", "assistant", "答")], opts, {
      trigger: "regenerate-message",
    });
    expect(body).toMatchObject({ trigger: "regenerate-message", message_id: "u1" });
    expect("messages" in body).toBe(false);
  });

  it("编辑：新消息照常只带最后一条，另带被编辑那条的 id", () => {
    const body = buildChatBody([msg("u9", "user", "改过的问法")], opts, {
      trigger: "submit-message",
      editMessageId: "u1",
    });
    expect(body).toMatchObject({ trigger: "submit-message", edit_message_id: "u1" });
    expect(body.messages).toHaveLength(1);
    expect(body.messages?.[0]?.id).toBe("u9");
  });

  it("文字里的技能标签随这一条发成 skills；没有就不带这个字段", () => {
    const body = buildChatBody([msg("u1", "user", "@[glossary](skill:glossary) 问")], opts);
    expect(body).toMatchObject({ skills: ["glossary"] });
    expect("skills" in buildChatBody([msg("u1", "user", "问")], opts)).toBe(false);
  });

  it("文字里的风格标签发成 style_tag；没插就不带", () => {
    const body = buildChatBody([msg("u1", "user", "用@[墨与铜](style:ink-copper)做个看板")], opts);
    expect(body).toMatchObject({ style_tag: "ink-copper" });
    expect("style_tag" in buildChatBody([msg("u1", "user", "问")], opts)).toBe(false);
  });

  it("分析模板标签发成 analysis_tag；没插就不带", () => {
    const body = buildChatBody(
      [msg("u1", "user", "@[示例分析](analysis:my-analysis)分析注册转化")],
      opts,
    );
    expect(body).toMatchObject({ analysis_tag: "my-analysis" });
    expect("analysis_tag" in buildChatBody([msg("u1", "user", "问")], opts)).toBe(false);
  });

  it("这一版没有的风格、分析模板标签换成普通文字再发，不让整条消息 422", () => {
    const gone: string[][] = [];
    const known = { styles: ["light"], analyses: [] };
    const send = (text: string, knownTags: () => typeof known | null) =>
      buildChatBody([msg("u1", "user", text)], {
        ...opts,
        knownTags,
        onDroppedTags: (labels) => gone.push(labels),
      });
    const text = "用@[旧主题](style:gone-blue)和@[旧分析](analysis:gone)看@[订单](view:s.o)";
    const body = send(text, () => known);
    expect("style_tag" in body || "analysis_tag" in body).toBe(false);
    expect(body.messages[0]!.parts).toEqual([
      { type: "text", text: "用「旧主题」和「旧分析」看@[订单](view:s.o)" },
    ]);
    expect(gone).toEqual([["旧主题", "旧分析"]]);
    expect(send("@[浅色](style:light)", () => known)).toMatchObject({ style_tag: "light" });

    expect(send(text, () => null)).toMatchObject({ style_tag: "gone-blue" });
    expect(gone).toHaveLength(1);
  });

  it("我的模板标签发成 page_template，不发 analysis_tag", () => {
    const id = "6f1c2b9e-0d7a-4a43-9a51-0b0f0b0f0b0f";
    const body = buildChatBody([msg("u1", "user", `照@[周报](template:${id})做`)], opts);
    expect(body).toMatchObject({ page_template: id });
    expect("analysis_tag" in body).toBe(false);
  });

  it("数据标签并进上下文，页面元素从输入框旁记着的完整内容里取", () => {
    const element = {
      kind: "element",
      id: "a1#p",
      label: "趋势",
      element: { artifact_id: "a1", version: 1, path: "p", tag: "section", text: "趋势" },
    };
    const body = buildChatBody(
      [msg("u1", "user", "比较@[订单](view:sales.orders)和@[趋势](element:a1#p)")],
      {
        ...opts,
        mentionPayload: (kind, id) => (kind === "element" && id === "a1#p" ? element : undefined),
      },
    );
    expect(body.context).toEqual([
      { kind: "model", id: "valuation", label: "估值" },
      { kind: "view", id: "sales.orders", label: "订单" },
      element,
    ]);
  });

  it("思考强度随请求发出；没选就不带", () => {
    const body = buildChatBody([msg("u1", "user", "问")], { ...opts, thinking: () => "high" });
    expect(body).toMatchObject({ thinking: "high" });
    expect("thinking" in buildChatBody([msg("u1", "user", "问")], opts)).toBe(false);
  });

  it("普通提交不带 edit_message_id", () => {
    const body = buildChatBody([msg("u1", "user", "问")], opts);
    expect("edit_message_id" in body).toBe(false);
  });

  it("重新生成时历史里没有用户消息就报错", () => {
    expect(() =>
      buildChatBody([msg("a1", "assistant", "答")], opts, { trigger: "regenerate-message" }),
    ).toThrow();
  });
});

describe("createAssistantTransport", () => {
  it("接入正在生成的会话只 GET 同一个会话的 stream，不再次 POST 或带聊天历史", async () => {
    const { tokens } = await import("@/lib/api");
    const token = vi.spyOn(tokens, "access", "get").mockReturnValue("resume-test");
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));
    try {
      const transport = createAssistantTransport(opts);
      expect(await transport.reconnectToStream({ chatId: "sdk-instance-id" })).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0]!;
      expect(url).toBe(`/api/v1/assistant/sessions/${opts.sessionId()}/stream`);
      expect(init?.method).toBe("GET");
      expect(init?.body).toBeUndefined();
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer resume-test");
    } finally {
      fetch.mockRestore();
      token.mockRestore();
    }
  });

  it("发往助手服务的聊天接口，并且用带刷新的 fetch", async () => {
    const transport = createAssistantTransport(opts) as unknown as Record<string, unknown>;
    expect(transport.api).toBe("/api/v1/assistant/chat");
  });

  it("任一窗口停止本轮，其他读者收到服务端 abort 后也按停止结束", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          [
            'data: {"type":"start","messageId":"reply"}',
            'data: {"type":"abort"}',
            "data: [DONE]",
            "",
          ].join("\n\n"),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    const onFinish = vi.fn();
    try {
      const chat = new Chat({
        transport: createAssistantTransport(opts),
        messages: [msg("user", "user", "问")],
        onFinish,
      });
      await chat.resumeStream();
      expect(onFinish).toHaveBeenCalledWith(
        expect.objectContaining({ isAbort: true, isError: false }),
      );
      expect(chat.status).toBe("ready");
    } finally {
      fetch.mockRestore();
    }
  });
});

describe("buildChatBody：带上对话里选的大模型", () => {
  const picked = { ...opts, model: () => "2" };

  it("提交、编辑、重新生成三种请求都带 model，都不带模式（2026-10-29 去掉了）", () => {
    const submit = buildChatBody([msg("1", "user", "问")], picked);
    expect(submit).toMatchObject({ model: "2" });
    const edit = buildChatBody([msg("1", "user", "问")], picked, { editMessageId: "u0" });
    expect(edit).toMatchObject({ model: "2", edit_message_id: "u0" });
    const again = buildChatBody([msg("1", "user", "问")], picked, {
      trigger: "regenerate-message",
    });
    expect(again).toMatchObject({ model: "2", message_id: "1" });
    expect([submit, edit, again].some((body) => "mode" in body)).toBe(false);
  });

  it("没有明确选模型（跟随平台默认）就不带 model 键，让服务端决定", () => {
    const auto = { ...opts, model: () => null };
    const body = buildChatBody([msg("1", "user", "问")], auto);
    expect("model" in body).toBe(false);
  });

  it("旧调用方不传 model 也能用", () => {
    const body = buildChatBody([msg("1", "user", "问")], opts);
    expect("model" in body).toBe(false);
    expect("mode" in body).toBe(false);
  });

  it("每次发送时才读当前的选择（发送中途改了下拉，下一条才生效）", () => {
    let model: string | null = "1";
    const live = { ...opts, model: () => model };
    expect(buildChatBody([msg("1", "user", "问")], live)).toMatchObject({ model: "1" });
    model = "2";
    expect(buildChatBody([msg("2", "user", "再问")], live)).toMatchObject({ model: "2" });
  });
});
