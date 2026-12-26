import { describe, expect, it } from "vitest";

import {
  docToMarked,
  fieldsOf,
  fileIdsIn,
  markOf,
  markedToDoc,
  mentionsIn,
  parseMarked,
  planInsert,
  plainText,
  rewriteFiles,
  tagMention,
  type Mention,
} from "./mentions";

const style: Mention = { kind: "style", id: "ink", label: "墨与铜" };
const donut: Mention = { kind: "component", id: "donut@1", label: "环形占比图" };

describe("标记的写法", () => {
  it("一个标签写成 @[名字](种类:编号)", () => {
    expect(markOf(donut)).toBe("@[环形占比图](component:donut@1)");
  });

  it("夹在中文里的标签能原样拆回来", () => {
    const text = `用${markOf(donut)}画各区域占比`;
    expect(parseMarked(text)).toEqual([
      { type: "text", text: "用" },
      { type: "mention", mention: donut },
      { type: "text", text: "画各区域占比" },
    ]);
  });

  it("相邻两个标签之间没有文字也分得开", () => {
    const text = markOf(style) + markOf(donut);
    expect(mentionsIn(text)).toEqual([style, donut]);
    expect(parseMarked(text).map((s) => s.type)).toEqual(["mention", "mention"]);
  });

  it("名字里有方括号、圆括号、反斜杠，编号里有圆括号也来回不变", () => {
    const odd: Mention = { kind: "file", id: "a(1)\\b", label: "表[终版](2) \\ 副本.xlsx" };
    const text = `看${markOf(odd)}和${markOf(donut)}`;
    expect(mentionsIn(text)).toEqual([odd, donut]);
    expect(plainText(text)).toBe("看「表[终版](2) \\ 副本.xlsx」和「环形占比图」");
  });

  it("用户自己打的 @[ 不会被当成标签", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "邮件 a@[x](style:ink) 和 @\\ 原样" }],
        },
      ],
    };
    const text = docToMarked(doc);
    expect(mentionsIn(text)).toEqual([]);
    expect(plainText(text)).toBe("邮件 a@[x](style:ink) 和 @\\ 原样");
    expect(docToMarked(markedToDoc(text))).toBe(text);
  });

  it("不认识的种类不当标签", () => {
    expect(mentionsIn("@[x](bogus:1)")).toEqual([]);
  });
});

describe("编辑器内容和带标记的文字", () => {
  it("多行、标签、换行来回转换不变", () => {
    const text = `第一行${markOf(style)}\n${markOf(donut)}第二行\n\n末行`;
    const doc = markedToDoc(text);
    expect(doc.content).toHaveLength(4);
    expect(doc.content[0]!.content).toEqual([
      { type: "text", text: "第一行" },
      { type: "ref", attrs: style },
    ]);
    expect(docToMarked(doc)).toBe(text);
  });

  it("空文字是一个空段落", () => {
    expect(markedToDoc("")).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
    expect(docToMarked(markedToDoc(""))).toBe("");
  });

  it("硬换行也写成换行", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a" },
            { type: "hardBreak" },
            { type: "text", text: "b" },
          ],
        },
      ],
    };
    expect(docToMarked(doc)).toBe("a\nb");
  });
});

describe("请求字段", () => {
  it("按种类填进现有字段", () => {
    const text = [
      markOf(style),
      markOf({ kind: "analysis", id: "trend-review", label: "趋势复盘" }),
      markOf({ kind: "skill", id: "glossary", label: "glossary" }),
      markOf({ kind: "view", id: "sales.orders", label: "订单" }),
      markOf({ kind: "dataset", id: "ds1", label: "销售数据集" }),
      markOf(donut),
      markOf({ kind: "file", id: "f1", label: "a.xlsx" }),
    ].join(" ");
    expect(fieldsOf(text)).toEqual({
      styleTag: "ink",
      analysisTag: "trend-review",
      pageTemplate: null,
      skills: ["glossary"],
      context: [
        { kind: "view", id: "sales.orders", label: "订单" },
        { kind: "dataset", id: "ds1", label: "销售数据集" },
      ],
    });
  });

  it("我的模板发成 page_template", () => {
    const text = markOf({
      kind: "template",
      id: "4d1c0a8e-0000-4000-8000-000000000001",
      label: "周报",
    });
    expect(fieldsOf(text)).toMatchObject({
      analysisTag: null,
      pageTemplate: "4d1c0a8e-0000-4000-8000-000000000001",
    });
  });

  it("页面元素从旁边记着的完整内容里取", () => {
    const element = {
      kind: "element",
      id: "a1#main>section",
      label: "趋势",
      element: {
        artifact_id: "a1",
        version: 2,
        path: "main>section",
        tag: "section",
        text: "趋势",
      },
    };
    const text = `改${markOf({ kind: "element", id: element.id, label: "趋势" })}`;
    expect(
      fieldsOf(text, (kind, id) => (kind === "element" && id === element.id ? element : undefined))
        .context,
    ).toEqual([element]);

    expect(fieldsOf(text).context).toEqual([]);
  });

  it("同一个技能写两次只发一次", () => {
    const skill = markOf({ kind: "skill", id: "glossary", label: "glossary" });
    expect(fieldsOf(skill + skill).skills).toEqual(["glossary"]);
  });

  it("文件标签的本地编号换成上传后的附件编号", () => {
    const text = `看${markOf({ kind: "file", id: "k1", label: "a.xlsx" })}${markOf({ kind: "file", id: "k2", label: "b.png" })}`;
    const out = rewriteFiles(
      text,
      new Map([
        ["k1", "id-1"],
        ["k2", "id-2"],
      ]),
    );
    expect(fileIdsIn(out)).toEqual(["id-1", "id-2"]);
    expect(plainText(out)).toBe("看「a.xlsx」「b.png」");
  });
});

describe("同种替换", () => {
  it("风格只能有一个：插第二个替换前一个", () => {
    const other: Mention = { kind: "style", id: "paper", label: "纸本" };
    expect(planInsert([style, donut], other)).toEqual({ action: "replace", replaced: [style] });
  });

  it("分析模板和我的模板共用一个位置", () => {
    const analysis: Mention = { kind: "analysis", id: "trend-review", label: "趋势复盘" };
    const mine: Mention = { kind: "template", id: "t1", label: "周报" };
    expect(planInsert([analysis], mine)).toEqual({ action: "replace", replaced: [analysis] });
  });

  it("同一个东西不重复插", () => {
    expect(planInsert([donut], { ...donut })).toEqual({ action: "skip", reason: "duplicate" });
  });

  it("技能最多三个", () => {
    const skills = ["a", "b", "c"].map((id): Mention => ({ kind: "skill", id, label: id }));
    expect(planInsert(skills, { kind: "skill", id: "d", label: "d" })).toEqual({
      action: "skip",
      reason: "too-many-skills",
    });
  });

  it("别的种类照常插", () => {
    expect(planInsert([style], donut)).toEqual({ action: "insert" });
  });
});

describe("模板库给的东西变成标签", () => {
  it("我的模板（mine: 前缀）是 template 种类", () => {
    expect(tagMention({ kind: "analysis", id: "mine:t1", name: "周报" })).toEqual({
      kind: "template",
      id: "t1",
      label: "周报",
    });
    expect(tagMention({ kind: "component", id: "donut@1", name: "环形占比图" })).toEqual(donut);
  });
});
