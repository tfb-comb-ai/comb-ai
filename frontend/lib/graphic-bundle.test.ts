import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("许可红线守卫：彻底不含 graphic-walker 与 react-leaflet", () => {
  it("package.json 与 package-lock.json 不含禁用依赖与 Hippocratic", () => {
    for (const file of ["package.json", "package-lock.json"]) {
      const text = readFileSync(join(root, file), "utf8");
      expect(text, file).not.toMatch(
        /@kanaries\/graphic-walker|"react-leaflet"|@react-leaflet\/core|Hippocratic/i,
      );
    }
  });

  it("前端源码不含 @kanaries/graphic-walker 或 @react-leaflet/core 导入", () => {
    const ban = /@kanaries\/graphic-walker|@react-leaflet\/core|from\s+["']react-leaflet["']/;
    const allowed = new Set([
      join(root, "lib", "graphic-bundle.test.ts"),
      join(root, "scripts", "check-no-react-leaflet.mjs"),
      join(root, "lightdash", "adapter", "shims", "packages", "react-leaflet.tsx"),
      join(root, "lightdash", "adapter", "shims", "packages", "react-leaflet.test.ts"),
    ]);
    const hits: string[] = [];
    for (const dir of ["app", "components", "lib", "i18n", "scripts", "lightdash/adapter"]) {
      for (const file of walk(join(root, dir))) {
        if (allowed.has(file)) continue;
        const text = readFileSync(file, "utf8");
        if (ban.test(text)) hits.push(file.slice(root.length + 1));
      }
    }
    expect(hits).toEqual([]);
  });
});
