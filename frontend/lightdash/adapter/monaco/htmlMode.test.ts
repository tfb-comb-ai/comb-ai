import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { disableHtmlLanguageService } from "./htmlMode";


function declaredFeatures(): string[] {
  const dts = readFileSync(
    join(__dirname, "..", "..", "..", "node_modules/monaco-editor/esm/vs/editor/editor.api.d.ts"),
    "utf8",
  );
  const html = dts.slice(dts.indexOf("namespace languages.html"));
  const block = html.slice(html.indexOf("interface ModeConfiguration"));
  return [...block.slice(0, block.indexOf("}")).matchAll(/readonly (\w+)\?: boolean/g)].map(
    (m) => m[1],
  );
}

describe("关闭 Monaco 的 html 语言服务", () => {
  it("把 Monaco 声明的每一项功能都关掉（升级 Monaco 新增功能项时会红）", () => {
    let applied: Record<string, boolean> = {};
    disableHtmlLanguageService({
      htmlDefaults: { setModeConfiguration: (config) => (applied = config) },
    });

    const features = declaredFeatures();
    expect(features.length).toBeGreaterThan(5);
    expect(Object.keys(applied).sort()).toEqual([...features].sort());
    expect(Object.values(applied).every((on) => on === false)).toBe(true);
  });
});
