import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";






const ROOT = join(__dirname, "..");
const LOCALES = ["zh-CN", "en", "ja", "ko", "fr", "de", "es", "pt-BR"];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|d)\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("host.json 的键", () => {
  it("代码里引用的键在每个语种里都有", () => {
    const catalogs = Object.fromEntries(
      LOCALES.map((l) => [
        l,
        JSON.parse(readFileSync(join(ROOT, "i18n", "locales", l, "host.json"), "utf8")) as Record<
          string,
          string
        >,
      ]),
    );
    const missing: string[] = [];
    for (const dir of ["lib", "components", "app"])
      for (const file of sources(join(ROOT, dir)))
        for (const match of readFileSync(file, "utf8").matchAll(/host:(m_[0-9a-f]{12})/g))
          for (const locale of LOCALES)
            if (!(match[1] in catalogs[locale]))
              missing.push(`${match[1]} 缺 ${locale}（${file.slice(ROOT.length + 1)}）`);
    expect([...new Set(missing)]).toEqual([]);
  });
});
