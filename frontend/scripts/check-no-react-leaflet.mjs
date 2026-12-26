

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const requireOut = process.argv.includes("--require-out");
const failures = [];

for (const file of ["package.json", "package-lock.json"]) {
  const full = join(root, file);
  const text = readFileSync(full, "utf8");
  const match = text.match(
    /@kanaries\/graphic-walker|"react-leaflet"|@react-leaflet\/core|Hippocratic/i,
  );
  if (match) failures.push(`${file}: 命中禁用词 ${match[0]}`);
}

for (const pkg of ["@kanaries/graphic-walker", "react-leaflet", "@react-leaflet/core"]) {
  if (existsSync(join(root, "node_modules", pkg))) failures.push(`node_modules/${pkg}: 禁止安装`);
}

function scanJs(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      scanJs(full);
      continue;
    }
    if (!/\.(js|mjs|cjs)$/.test(entry.name)) continue;
    const text = readFileSync(full, "utf8");
    const match = text.match(
      /react-leaflet|@react-leaflet\/core|LeafletContext|Hippocratic|@kanaries\/graphic-walker/i,
    );
    if (match) failures.push(`${relative(root, full)}: 产物命中禁用词 ${match[0]}`);
  }
}

const outDir = join(root, "out");
if (existsSync(outDir)) {
  scanJs(outDir);
} else if (requireOut) {
  failures.push("out/: 未找到静态导出产物目录");
}

const prebuiltEe = join(root, "ee", "index.js");
if (existsSync(prebuiltEe)) {
  const text = readFileSync(prebuiltEe, "utf8");
  const match = text.match(
    /react-leaflet|@react-leaflet\/core|LeafletContext|Hippocratic|@kanaries\/graphic-walker/i,
  );
  if (match) failures.push(`ee/index.js: 预打包产物命中禁用词 ${match[0]}`);
}

if (failures.length > 0) {
  console.error("react-leaflet / Hippocratic 守卫检查失败：\n" + failures.join("\n"));
  process.exit(1);
}
console.log("react-leaflet / Hippocratic 守卫检查通过。");
