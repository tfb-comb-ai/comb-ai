import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";





const ROOT = join(__dirname, "..");
const SKIP = new Set(["node_modules", ".next", "out", "ee", "public", "test-results"]);
const SKIP_PATHS = ["lightdash/common", "lightdash/formula", "lightdash/frontend"];
const IMPORTS_EE =
  /(?:from\s+["']@\/ee(?:\/[^"']*)?["']|import\s+["']@\/ee(?:\/[^"']*)?["']|import\(\s*["']@\/ee)/;

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const rel = relative(ROOT, path);
    if (SKIP.has(name) || SKIP_PATHS.includes(rel)) continue;
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx|mts)$/.test(name)) out.push(rel);
  }
  return out;
}

describe("社区代码与 ee 的边界", () => {
  it("只在 app/providers.tsx 里 import @/ee", () => {
    const offenders = walk(ROOT, []).filter(
      (file) =>
        file !== "lib/ee-boundary.test.ts" &&
        IMPORTS_EE.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(offenders).toEqual(["app/providers.tsx"]);
  });
});
