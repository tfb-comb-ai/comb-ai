import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";






const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
  string,
  Record<string, string> | undefined
>;

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(path);
  }
  return out;
}

describe("标准 Office 不用 Univer 的商业包", () => {
  it("package.json 里没有 @univerjs-pro，Univer 的包都是 Apache-2.0", () => {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(deps).filter((name) => name.startsWith("@univerjs-pro"))).toEqual([]);
    for (const name of Object.keys(deps).filter((n) => n.startsWith("@univerjs/"))) {
      const meta = JSON.parse(
        readFileSync(join(root, "node_modules", name, "package.json"), "utf8"),
      ) as { license?: string };
      expect([name, meta.license]).toEqual([name, "Apache-2.0"]);
    }
  });

  it("node_modules 里没有装上 @univerjs-pro（不论是谁带进来的）", () => {
    expect(existsSync(join(root, "node_modules", "@univerjs-pro"))).toBe(false);
  });

  it("代码里没有 import 商业包，也没有配 Univer 的授权", () => {
    const hits = ["lib", "components", "app", "ee"].flatMap((dir) =>
      existsSync(join(root, dir))
        ? sources(join(root, dir)).filter((file) => {
            if (file.endsWith("no-pro.test.ts")) return false;
            const text = readFileSync(file, "utf8");
            return /@univerjs-pro\/|univerjs-pro|UNIVER_LICENSE|univer\.license/i.test(text);
          })
        : [],
    );
    expect(hits).toEqual([]);
  });
});
