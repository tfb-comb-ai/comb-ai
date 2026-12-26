import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { describe, expect, it } from "vitest";

import {
  REHYPE_PLUGINS,
  REMARK_PLUGINS,
  imageSource,
  resolveLink,
  splitFrontmatter,
} from "./pipeline";
import { buildToc, flattenToc } from "./toc";

const render = (md: string) =>
  String(
    unified()
      .use(remarkParse)
      .use(REMARK_PLUGINS)
      .use(remarkRehype, { allowDangerousHtml: true })
      .use(REHYPE_PLUGINS)
      .use(rehypeStringify)
      .processSync(md),
  );

describe("清洗白名单（撤掉白名单这些用例要红）", () => {
  it("去掉 <script>、事件属性、javascript: 链接", () => {
    const html = render(
      '<script>alert(1)</script>\n\n<img src="x.png" onerror="alert(1)">\n\n[a](javascript:alert(1))',
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");
  });
  it("file: 图片地址去掉", () => {
    expect(render("![x](file:///etc/passwd)")).not.toContain("file:");
  });
  it("伪造的 data-callout 值去掉，真的提示块留下", () => {
    expect(render('<blockquote data-callout="evil">x</blockquote>')).not.toContain("evil");
    const callout = render("> [!WARNING]\n> 小心");
    expect(callout).toContain('data-callout="warning"');
    expect(callout).not.toContain("[!WARNING]");
  });
  it("标记不独占一行的不是提示块", () => {
    expect(render("> [!NOTE] 旁白")).not.toContain("data-callout");
  });
  it("details / kbd 放行，style 属性不放行", () => {
    const html = render(
      '<details open><summary>s</summary>x</details>\n\n<kbd style="color:red">K</kbd>',
    );
    expect(html).toContain("<details open");
    expect(html).toContain("<kbd>K</kbd>");
  });
  it("标题有编号（同名加后缀），块带源码行号", () => {
    const html = render("# 概览\n\n段落\n\n## 概览");
    expect(html).toContain('id="概览"');
    expect(html).toContain('id="概览-1"');
    expect(html).toMatch(/<p data-source-line="3"/);
  });
  it("裸链接停在中文标点前", () => {
    expect(render("见 https://example.com/a）。")).toContain('href="https://example.com/a"');
  });
});

describe("链接与图片", () => {
  it("相对链接按当前文件的目录解析，越过根不解析", () => {
    expect(resolveLink("b.md", "docs/a.md")).toEqual({ kind: "repo", path: "docs/b.md" });
    expect(resolveLink("../x.sql#L12", "docs/a.md")).toEqual({
      kind: "repo",
      path: "x.sql",
      line: 12,
    });
    expect(resolveLink("../../x.sql", "docs/a.md")).toEqual({ kind: "none" });
    expect(resolveLink("c.md#用法", "a.md")).toEqual({
      kind: "repo",
      path: "c.md",
      anchor: "用法",
    });
  });
  it("附件里（没有所在目录）相对链接只是文字；外链、锚点", () => {
    expect(resolveLink("b.md", null)).toEqual({ kind: "none" });
    expect(resolveLink("https://a.com", null)).toEqual({ kind: "external", href: "https://a.com" });
    expect(resolveLink("#x", null)).toEqual({ kind: "anchor", id: "x" });
    expect(resolveLink("vbscript:x", "a.md")).toEqual({ kind: "none" });
  });
  it("图片：data 只认四种位图，http 是外部，其余是仓库路径", () => {
    expect(imageSource("data:image/png;base64,AA", null).kind).toBe("data");
    expect(imageSource("data:image/svg+xml,<svg>", null).kind).toBe("none");
    expect(imageSource("https://t.cn/a.png", null).kind).toBe("external");
    expect(imageSource("img/a.png", "docs/a.md")).toEqual({ kind: "repo", path: "docs/img/a.png" });
  });
});

describe("frontmatter 与目录", () => {
  it("frontmatter 换成同样多的空行，行号不错位", () => {
    const { meta, body } = splitFrontmatter("---\ntitle: x\n---\n# 标题\n");
    expect(meta).toBe("title: x");
    expect(body.split("\n")[3]).toBe("# 标题");
  });
  it("目录编号和正文里的 id 一致（同名加后缀）", () => {
    expect(flattenToc(buildToc("# A\n## B\n## B\n")).map((i) => i.id)).toEqual(["a", "b", "b-1"]);
  });
});
