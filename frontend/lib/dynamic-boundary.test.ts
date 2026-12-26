import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";






const ROOTS = ["app", "components", "ee", "lib", "lightdash/adapter"];

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.") ? [path] : [];
  });


function calls(source: string): string[] {
  return [...source.matchAll(/\bdynamic\(/g)].map(({ index }) => {
    let depth = 0;
    for (let i = source.indexOf("(", index); i < source.length; i++) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")" && --depth === 0) return source.slice(index, i + 1);
    }
    return source.slice(index);
  });
}

it("懒加载的组件都自带等待边界，不会把整个外壳挂起", () => {
  const found = ROOTS.flatMap(files).flatMap((path) => {
    const source = readFileSync(path, "utf8");
    return source.includes('from "next/dynamic"')
      ? calls(source).map((call) => ({ path, call }))
      : [];
  });
  expect(found.length).toBeGreaterThan(10);
  expect(found.filter(({ call }) => !/ssr: false|\bloading\b/.test(call))).toEqual([]);
});
