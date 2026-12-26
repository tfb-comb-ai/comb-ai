import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";




const layout = resolve(__dirname, "../app/layout.tsx");
const source = readFileSync(layout, "utf8");

describe("字体自托管", () => {
  it("不从 Google Fonts 下载", () => {
    expect(source).not.toMatch(/from\s+["']next\/font\/google["']/);
  });
  it("引用的字体文件都在仓库里", () => {
    const paths = [...source.matchAll(/["'](\.\/fonts\/[^"']+\.woff2)["']/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) expect(existsSync(resolve(dirname(layout), path)), path).toBe(true);
  });
  it("等宽字体的后备也是等宽，不做 Arial 尺寸换算", () => {
    expect(source).toMatch(
      /--font-plex-mono[\s\S]*fallback: \[[^\]]*monospace[^\]]*\][\s\S]*adjustFontFallback: false/,
    );
  });
});
