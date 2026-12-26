import { describe, expect, it } from "vitest";
import { formatTooltipWithoutImages } from "./vegaTooltip";

const escape = (v: unknown) => String(v).replaceAll("<", "&lt;");

describe("formatTooltipWithoutImages", () => {
  it("提示对象里的 image 不渲染（它绕过 loader 直接 <img src> 外部地址，能把查看者的数据带出去）", () => {
    const html = formatTooltipWithoutImages(
      {
        title: "债券 A",
        image: "https://evil.example/x.png?v=123456789012345678.129",
        金额: "1.5",
      },
      escape,
    );
    expect(html).not.toMatch(/<img|evil/);
    expect(html).toContain("<h2>债券 A</h2>");
    expect(html).toContain('<td class="key">金额</td><td class="value">1.5</td>');
  });

  it("标量与数组照上游：经 valueToHtml 转义", () => {
    expect(formatTooltipWithoutImages("<b>", escape)).toBe("&lt;b>");
    expect(formatTooltipWithoutImages(["a", 1], escape)).toBe("[a, 1]");
  });
});
