import MarkdownPreview from "@uiw/react-markdown-preview";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultSchema } from "rehype-sanitize";
import { describe, expect, it } from "vitest";
import { sanitizeMarkdown } from "./markdown";

const render = (source: string, plugins = sanitizeMarkdown()) =>
  renderToStaticMarkup(createElement(MarkdownPreview, { source, rehypePlugins: plugins }));

describe("Markdown 渲染的清洗（1c 终审 C1）", () => {
  it("看板 Markdown 图块 / 提示框里的 HTML 不能执行脚本（srcdoc iframe 与父页同源，能读 token）", () => {
    const html = render(
      [
        '<iframe srcdoc="<script>alert(document.domain)</script>"></iframe>',
        "<script>alert(1)</script>",
        '<img src="x.png" onerror="alert(1)">',
        '<a href="javascript:alert(1)">点我</a>',
        '<object data="https://evil.example/x.swf"></object>',
      ].join("\n\n"),
    );
    for (const bad of ["<iframe", "srcdoc", "<script", "onerror", "javascript:", "<object"])
      expect(html).not.toContain(bad);
  });

  it("不产生外部请求：外部图片（HTML 与 Markdown 两种写法）、行内样式里的 url() 都去掉", () => {
    const html = render(
      [
        '<img src="https://evil.example/a.png">',
        "![b](https://evil.example/b.png)",
        '<img src="//evil.example/c.png">',
        '<img srcset="https://evil.example/d.png 2x" src="/ok.png">',
      ].join("\n\n"),
    );
    expect(html).not.toContain("evil.example");
    expect(html).toContain('src="/ok.png"');

    const styled = render(
      '<p style="background:url(https://evil.example/e.png)">x</p><p style="color:red">y</p>',
      sanitizeMarkdown({
        ...defaultSchema,
        attributes: {
          ...defaultSchema.attributes,
          "*": [...defaultSchema.attributes!["*"], "style"],
        },
      }),
    );
    expect(styled).not.toContain("evil.example");
    expect(styled).toContain("color:red");
  });

  it("正常的 Markdown 照常渲染", () => {
    const html = render("估值口径：**期末账面价值**\n\n[说明](https://example.com/doc)");
    expect(html).toContain("<strong>期末账面价值</strong>");
    expect(html).toContain('href="https://example.com/doc"');
  });
});
