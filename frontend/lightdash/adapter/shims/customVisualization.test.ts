import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// SHUZI-PATCH

const root = join(__dirname, "..", "..", "..");
const src = readFileSync(
  join(root, "lightdash/frontend/components/CustomVisualization/index.tsx"),
  "utf8",
);
const block = (start: string) => {
  const i = src.indexOf(start);
  expect(i, start).toBeGreaterThan(-1);
  let depth = 0;
  for (let j = i + start.length - 1; j < src.length; j++) {
    if (src[j] === "{") depth++;
    if (src[j] === "}" && --depth === 0) return src.slice(i, j + 1);
  }
  throw new Error("没找到 " + start + " 的结尾");
};

describe("自定义图交给 vega-embed 的规格和选项", () => {
  it("规格里的 usermeta 被去掉（usermeta.embedOptions 会覆盖我们传的选项）", () => {
    const spec = block("spec={{");
    expect(spec).toMatch(/\.\.\.spec,\s*usermeta: undefined,/);
  });

  it("globalCursor 固定关掉、不生成规格里的输入控件（两个键都在展开之后）", () => {
    expect(block("spec={{")).toMatch(
      /events: \{ \.\.\.\(spec\.config\?\.events \|\| \{\}\), globalCursor: false, bind: 'none' \}/,
    );
  });

  it("选项：canvas 渲染、不加载外部资源、提示框不渲染图片、没有导出菜单", () => {
    const options = block("options={{");
    expect(options).toContain("loader: NO_EXTERNAL_LOADER");
    expect(options).toContain("tooltip: { formatTooltip: formatTooltipWithoutImages }");
    expect(options).toContain("actions: false");
    expect(options).toContain("renderer: 'canvas'");
  });

  it("外层容器压住规格里的 cursor: url(…)", () => {
    expect(src).toContain("'shuzi-vega-no-cursor'");
    const css = readFileSync(join(root, "app/globals.css"), "utf8");
    expect(css).toMatch(
      /\.shuzi-vega-no-cursor,\s*\.shuzi-vega-no-cursor \* \{\s*cursor: auto !important;\s*\}/,
    );
  });
});
