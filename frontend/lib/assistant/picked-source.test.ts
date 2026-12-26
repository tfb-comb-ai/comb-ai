import { describe, expect, it } from "vitest";

import { annotate } from "./page-source";
import { elementItem } from "./picked";

const HTML =
  '<html><body><main><section data-card="a"><h2>标题</h2><p>一段</p></section></main></body></html>';

describe("拾取到的元素 → 源码里的起止（代码阅读设计 §6.2、§6.3）", () => {
  it("编号和拼页面时同一份：src → 这一版源码里那个元素的整段", () => {

    const src = /<p data-sz-src="(n\d+)"/.exec(annotate(HTML))![1]!;
    const item = elementItem(
      { id: "art", version: 2, html: HTML },
      { path: "p", tag: "p", text: "一段", rect: { x: 0, y: 0, width: 1, height: 1 }, src },
    );
    const source = (item.element as { source?: { start: number; end: number } }).source!;
    expect(HTML.slice(source.start, source.end)).toBe("<p>一段</p>");
  });
  it("没有源码、编号对不上：不带起止（只是线索）；新字段原样带上", () => {
    const picked = {
      path: '[data-card="a"]',
      selector: 'main > [data-card="a"]',
      tag: "section",
      text: "",
      rect: { x: 0, y: 0, width: 1, height: 1 },
      src: "n99",
      role: "region",
      styles: { "font-size": "14px" },
    };
    const item = elementItem({ id: "art", version: 1, html: HTML }, picked);
    expect(item.element).not.toHaveProperty("source");
    expect(item.element).toMatchObject({
      selector: 'main > [data-card="a"]',
      role: "region",
      styles: { "font-size": "14px" },
    });
    expect(
      elementItem({ id: "art", version: 1 }, { ...picked, src: "n1" }).element,
    ).not.toHaveProperty("source");
  });
});
