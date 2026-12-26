// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sanitizeSvg, svgDataUrl } from "./sanitize";

describe("sanitizeSvg：模型写的 SVG / Mermaid 输出不能带脚本或外联", () => {
  it("去掉 script、foreignObject、事件属性", () => {
    const dirty =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script>' +
      '<foreignObject><div>hi</div></foreignObject><rect width="10" height="10" onclick="x()"/></svg>';
    const clean = sanitizeSvg(dirty);
    expect(clean).not.toMatch(/script|foreignObject|onload|onclick|alert/i);
    expect(clean).toContain("<rect");
  });

  it("去掉外部引用：href / xlink:href 只放行页内锚点和 data:image", () => {
    const dirty =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      '<image href="http://evil.example/a.png"/><use xlink:href="http://evil.example/x.svg#a"/>' +
      '<a href="javascript:alert(1)"><text>t</text></a><use href="#local"/></svg>';
    const clean = sanitizeSvg(dirty);
    expect(clean).not.toMatch(/evil\.example|javascript:/i);
    expect(clean).toContain("<text");
  });

  it("保留合法图形与文字", () => {
    const ok =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#f00"/><text x="1" y="2">金额</text></svg>';
    const clean = sanitizeSvg(ok);
    expect(clean).toContain("<circle");
    expect(clean).toContain("金额");
    expect(clean).toContain("viewBox");
  });

  it("不是 SVG 的输入得到空串，不抛错", () => {
    expect(sanitizeSvg("<p>hello</p>")).toBe("");
    expect(sanitizeSvg("")).toBe("");
  });
});

describe("svgDataUrl", () => {
  it("净化后编成 data: 图像地址（img 里的 SVG 本身也不会执行脚本）", () => {
    const url = svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script><rect/></svg>',
    );
    expect(url?.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(url ?? "")).not.toContain("script");
  });

  it("净化后什么都没有就没有地址", () => {
    expect(svgDataUrl("<p/>")).toBeNull();
  });
});

describe("sanitizeSvg 的 allowStyle：Mermaid 的主题全在 <style> 里", () => {
  const themed =
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(http://evil.example/a.css);' +
    ".node rect{fill:#eee;stroke:url(#grad)}.x{background:url(http://evil.example/p.png)}</style>" +
    '<g class="node"><rect width="3" height="3"/></g></svg>';

  it("默认不让 style 过：模型直接写的 SVG 不需要它", () => {
    expect(sanitizeSvg(themed)).not.toContain("<style");
  });

  it("allowStyle 时保留样式，但去掉 @import 和外部 url()，页内引用 url(#id) 保留", () => {
    const clean = sanitizeSvg(themed, { allowStyle: true });
    expect(clean).toContain("<style");
    expect(clean).toContain("fill:#eee");
    expect(clean).toContain("url(#grad)");
    expect(clean).not.toMatch(/@import|evil\.example/);
  });
});
