import { describe, expect, it } from "vitest";

import {
  ancestorsOf,
  annotate,
  applyChange,
  indexTags,
  parseStyle,
  stripMarks,
  tagAt,
  type SourceTag,
} from "./page-source";

const PAGE = `<!doctype html><html data-style="light"><head>
<script type="application/json" id="sz-queries">{"q": {"request": {}}}</script>
<style>.a > .b { color: red }</style></head>
<body><main class="sz-page">
<section data-sz="trend@1" data-card="t" data-card-title="趋势 &amp; 对比" data-query="q"></section>
<div class="note" title="a > b">说明 <b>重点</b></div>
<p id="lead">一段话</p><br/>
<script>var s = "<div data-card='fake'>"; document.write('<p>x</p>');</script>
</main></body></html>`;

const srcOf = (tags: SourceTag[], pick: (tag: SourceTag) => boolean) => tags.find(pick)!.src;

describe("源码位置编号：只在宿主一份", () => {
  it("按开始标签在源码里出现的顺序编号；脚本里的字符串、属性值里的 > 都不算标签", () => {
    const tags = indexTags(PAGE);
    expect(tags.map((tag) => `${tag.src}:${tag.name}`)).toEqual([
      "n1:main",
      "n2:section",
      "n3:div",
      "n4:b",
      "n5:p",
      "n6:br",
    ]);

    expect(tags.some((tag) => tag.name === "script" || tag.name === "style")).toBe(false);
    expect(tagAt(PAGE, "n3")!.attrs.title).toBe("a > b");
    expect(tagAt(PAGE, "n2")!.attrs["data-card-title"]).toBe("趋势 & 对比");
  });

  it("拼页面时给每个标签加上编号，去掉后逐字回到原文", () => {
    const marked = annotate(PAGE);
    expect(marked).toContain(
      '<section data-sz="trend@1" data-card="t" data-card-title="趋势 &amp; 对比" data-query="q" data-sz-src="n2">',
    );
    expect(marked).toContain('<br data-sz-src="n6"/>');
    expect(marked).toContain(`<script>var s = "<div data-card='fake'>"`);
    expect(stripMarks(marked)).toBe(PAGE);

    expect(annotate(marked)).toBe(marked);
  });

  it("只有片段、没有 <html> 的页面也能编号", () => {
    expect(annotate('<div class="x">a</div><span>b</span>')).toBe(
      '<div class="x" data-sz-src="n1">a</div><span data-sz-src="n2">b</span>',
    );
  });
});

describe("把改动套在源码上：只改那一个开始标签 / 那一段文字", () => {
  const tags = indexTags(PAGE);
  const card = srcOf(tags, (tag) => tag.name === "section");
  const note = srcOf(tags, (tag) => tag.name === "div");
  const lead = srcOf(tags, (tag) => tag.name === "p");

  const only = (before: string, after: string, from: string, to: string) => {

    expect(after.replace(to, from)).toBe(before);
  };

  it("改、加、去掉属性；值里的引号和 & 转义", () => {
    const after = applyChange(PAGE, card, {
      attrs: { "data-height": "360", "data-card-title": '区域 "对比"', "data-query": null },
    });
    only(
      PAGE,
      after,
      '<section data-sz="trend@1" data-card="t" data-card-title="趋势 &amp; 对比" data-query="q">',
      '<section data-sz="trend@1" data-card="t" data-card-title="区域 &quot;对比&quot;" data-height="360">',
    );
  });

  it("内联样式：只合并改到的那几项，原来的顺序和别的写法不动", () => {
    const styled = PAGE.replace('<p id="lead">', '<p id="lead" style="color: red; margin:4px">');
    const after = applyChange(styled, lead, { style: { margin: "12px", padding: "8px" } });
    only(
      styled,
      after,
      '<p id="lead" style="color: red; margin:4px">',
      '<p id="lead" style="color: red; margin: 12px; padding: 8px">',
    );

    expect(applyChange(after, lead, { style: { color: null, margin: null, padding: null } })).toBe(
      PAGE,
    );
  });

  it("没有 style 的元素加一条；属性值里的 > 不会让它插错地方", () => {
    const after = applyChange(PAGE, note, { style: { "background-color": "var(--sz-accent)" } });
    only(
      PAGE,
      after,
      '<div class="note" title="a > b">',
      '<div class="note" title="a > b" style="background-color: var(--sz-accent)">',
    );
  });

  it("就地改文字：只换那段文本，按文本转义；里面还有别的标签的不能这样改", () => {
    const after = applyChange(PAGE, lead, { text: "新的 <话> & 说明" });
    only(PAGE, after, '<p id="lead">一段话</p>', '<p id="lead">新的 &lt;话&gt; &amp; 说明</p>');
    expect(() => applyChange(PAGE, note, { text: "x" })).toThrow();
  });

  it("删除元素：连同它的内容一起去掉", () => {
    const after = applyChange(PAGE, note, { remove: true });
    expect(after).toBe(PAGE.replace('<div class="note" title="a > b">说明 <b>重点</b></div>', ""));
  });

  it("编号对不上（页面变了）就报错，不改别的标签", () => {
    expect(() => applyChange(PAGE, "n99", { attrs: { id: "x" } })).toThrow();
  });

  it("不许借编辑写进事件属性和编号", () => {
    expect(() => applyChange(PAGE, lead, { attrs: { onclick: "alert(1)" } })).toThrow();
    expect(() => applyChange(PAGE, lead, { attrs: { "data-sz-src": "n1" } })).toThrow();
  });
});

describe("内联样式的读写", () => {
  it("分号在括号和引号里不算分隔", () => {
    expect(parseStyle("background: url('a;b.png'); color: rgb(1, 2, 3) ;")).toEqual([
      ["background", "url('a;b.png')"],
      ["color", "rgb(1, 2, 3)"],
    ]);
  });
});

describe("编辑模式的工作副本：带着编号改，删掉、挪动之后编号不重排", () => {
  const marked = annotate(PAGE);
  const tags = indexTags(marked);
  const note = srcOf(tags, (tag) => tag.attrs.class === "note");
  const lead = srcOf(tags, (tag) => tag.attrs.id === "lead");
  const card = srcOf(tags, (tag) => tag.attrs["data-card"] === "t");

  it("删掉一个元素后，后面的元素还认原来的编号（框里那份页面没有重新编号）", () => {
    const after = applyChange(marked, note, { remove: true });

    expect(tagAt(after, lead)!.attrs.id).toBe("lead");
    const changed = applyChange(after, lead, { attrs: { title: "x" } });
    expect(stripMarks(changed)).toBe(
      stripMarks(after).replace('<p id="lead">', '<p id="lead" title="x">'),
    );
  });

  it("挪到另一个元素前面 / 后面：只剪下那一段贴过去，别处逐字不动", () => {
    const before = applyChange(marked, lead, { move: { where: "before", target: card } });
    const clean = stripMarks(before);
    expect(clean.indexOf('<p id="lead">一段话</p>')).toBeLessThan(clean.indexOf("<section"));
    expect(clean.replace('<p id="lead">一段话</p>', "")).toBe(
      PAGE.replace('<p id="lead">一段话</p>', ""),
    );
    const after = applyChange(marked, card, { move: { where: "after", target: note } });
    const text = stripMarks(after);
    expect(text.indexOf("</div><section")).toBeGreaterThan(0);

    const again = applyChange(after, card, { attrs: { "data-card-title": "新" } });
    expect(stripMarks(again)).toContain('data-card="t" data-card-title="新"');
  });

  it("不能挪进自己里面", () => {
    const b = srcOf(tags, (tag) => tag.name === "b");
    expect(() => applyChange(marked, note, { move: { where: "before", target: b } })).toThrow();
  });

  it("层级：从外到里包着它的元素", () => {
    const b = srcOf(tags, (tag) => tag.name === "b");
    expect(ancestorsOf(marked, b).map((tag) => tag.name)).toEqual(["main", "div"]);
  });
});
