import { describe, expect, it } from "vitest";

import { CARRIED_MARK } from "./carried";
import {
  conversationTitle,
  exportFileName,
  isReceipt,
  messageCopyText,
  type ChatMessage,
} from "./conversation-text";
import { receiptText } from "./receipt";

const assistant = (...parts: ChatMessage["parts"]): ChatMessage => ({ role: "assistant", parts });
const user = (text: string): ChatMessage => ({ role: "user", parts: [{ type: "text", text }] });

describe("messageCopyText", () => {
  it("用户消息就是他发的原文", () => {
    expect(messageCopyText(user("上个月各区域的营收\n是多少？"))).toBe(
      "上个月各区域的营收\n是多少？",
    );
  });

  it("助手消息只取正文：不含思考、工具调用 / 结果、插话", () => {
    const text = messageCopyText(
      assistant(
        { type: "reasoning", text: "先查一下" },
        { type: "text", text: "我先查一下。" },
        {
          type: "tool-cube_query",
          toolCallId: "c1",
          state: "output-available",
          input: { q: 1 },
          output: { queryId: "c1", rowCount: 2 },
        },
        { type: "data-steer", data: { id: "s1", text: "只看华东" } },
        { type: "text", text: "## 结论\n\n华东最高。" },
      ),
    );
    expect(text).toBe("我先查一下。\n\n## 结论\n\n华东最高。");
  });

  it("截断后接着写的两段接成一段；空白文字部件不留空行", () => {
    const text = messageCopyText(
      assistant(
        { type: "text", text: "前半句" },
        { type: "tool-continue_writing", toolCallId: "k", state: "output-available" },
        { type: "text", text: "，后半句。" },
        { type: "text", text: "  \n" },
      ),
    );
    expect(text).toBe("前半句，后半句。");
  });

  it("只有工具调用没有文字时是空串（界面据此不给复制）", () => {
    expect(
      messageCopyText(assistant({ type: "tool-x", toolCallId: "a", state: "output-available" })),
    ).toBe("");
  });
});

describe("conversationTitle / isReceipt", () => {
  it("取第一条真正的用户发言的前 30 个字，跳过回执和带来的摘要", () => {
    const messages = [
      user(receiptText({ call: "c", items: [{ kind: "model", code: "m", status: "applied" }] })),
      user(`${CARRIED_MARK}{"title":"旧"}\n摘要`),
      user("  上个月\n各区域   的营收是多少，请按区域和产品线拆开并给出同比环比变化"),
    ];
    expect(isReceipt(messages[0]!)).toBe(true);
    expect(isReceipt(messages[1]!)).toBe(true);
    expect(isReceipt(messages[2]!)).toBe(false);
    const title = conversationTitle(messages)!;
    expect(title.startsWith("上个月 各区域 的营收是多少")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(30);
  });

  it("还没有用户发言就没有标题", () => {
    expect(conversationTitle([])).toBeNull();
    expect(conversationTitle([assistant({ type: "text", text: "你好" })])).toBeNull();
  });
});

describe("exportFileName", () => {
  it("去掉路径和系统保留字符", () => {
    expect(exportFileName('a/b\\c:d*e?"f<g>h|i', "json", "对话")).toBe("a b c d e f g h i.json");
    expect(exportFileName("../etc/passwd", "md", "对话")).toBe("etc passwd.md");
  });
  it("空标题用兜底名，过长会截断", () => {
    expect(exportFileName("  /// ", "json", "对话")).toBe("对话.json");
    expect(exportFileName("x".repeat(200), "md", "对话")).toBe(`${"x".repeat(80)}.md`);
  });
});

describe("带附件的用户消息", () => {
  const file = (name: string) => ({
    type: "data-attachment",
    data: {
      id: name,
      name,
      mediaType: "image/png",
      size: 1,
      thumbnail: "data:image/png;base64,AA",
    },
  });
  it("复制：原文后面跟文件名引用，不带缩略图", () => {
    const text = messageCopyText({
      role: "user",
      parts: [{ type: "text", text: "看图" }, file("a.png"), file("b.png")],
    });
    expect(text).toBe("看图\n\n[附件：a.png]\n[附件：b.png]");
    expect(text).not.toContain("data:");
  });
  it("只有附件的第一条消息：标题用第一个文件名（和服务端起名同一条规则）", () => {
    expect(conversationTitle([{ role: "user", parts: [file("季度报表.pdf")] }])).toBe(
      "季度报表.pdf",
    );
  });
});

describe("输入框里的引用标签", () => {
  const marked: ChatMessage = {
    role: "user",
    parts: [
      { type: "text", text: "用@[环形占比图](component:donut@1)画@[a.xlsx](file:f1)" },
      { type: "data-attachment", data: { id: "f1", name: "a.xlsx", mediaType: "x", size: 1 } },
      { type: "data-attachment", data: { id: "f2", name: "b.png", mediaType: "x", size: 1 } },
    ],
  };

  it("复制写成「名字」，文字里出现过的附件不再另起一行", () => {
    expect(messageCopyText(marked)).toBe("用「环形占比图」画「a.xlsx」\n\n[附件：b.png]");
  });

  it("标题也写名字，不出现标记", () => {
    expect(conversationTitle([marked])).toBe("用「环形占比图」画「a.xlsx」");
  });
});
