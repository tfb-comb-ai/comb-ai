import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";


const FRONTEND = join(__dirname, "..");
const ROOTS = ["lib", "components", "scripts"];

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx|mjs)$/.test(name) && !name.endsWith(".test.ts")) out.push(path);
  }
}

describe("Orca 的出处登记", () => {
  it("带“改编自 Orca”头的文件都在 THIRD_PARTY_NOTICES.md 里", () => {
    const notices = readFileSync(join(FRONTEND, "..", "THIRD_PARTY_NOTICES.md"), "utf8");
    expect(notices).toContain("Copyright (c) 2026 Lovecast Inc.");
    const files: string[] = [];
    for (const root of ROOTS) walk(join(FRONTEND, root), files);
    const adapted = files.filter((file) => readFileSync(file, "utf8").includes("改编自 Orca"));
    expect(adapted.length).toBeGreaterThan(0);
    for (const file of adapted) expect(notices).toContain(`frontend/${relative(FRONTEND, file)}`);
  });
});
