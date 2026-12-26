#!/usr/bin/env node





import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EE = join(dirname(fileURLToPath(import.meta.url)), "..", "ee");

export function render(dir = EE) {
  const features = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "register.ts")))
    .map((d) => d.name)
    .sort();
  return [
    "// 生成物：node scripts/ee-features.mjs（每个商业功能目录自己登记插槽，见各目录的 register.ts）",
    ...features.map((name) => `import "./${name}/register";`),
    "",
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv.find((a, i) => i > 1 && !a.startsWith("--")) ?? EE;
  const target = join(dir, "features.ts");
  const want = render(dir);
  if (process.argv.includes("--check")) {
    const have = existsSync(target) ? readFileSync(target, "utf8") : "";
    if (have !== want) {
      console.error("frontend/ee/features.ts 过期了：跑 node scripts/ee-features.mjs");
      process.exit(1);
    }
  } else {
    writeFileSync(target, want);
  }
}
