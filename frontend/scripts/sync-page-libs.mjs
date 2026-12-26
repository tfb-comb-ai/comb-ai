



import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = resolve(root, "public/page-libs");
const LIBS = [
  { name: "echarts", pkg: "echarts", from: "dist/echarts.min.js", global: "echarts" },
  { name: "tailwind", pkg: "@tailwindcss/browser", from: "dist/index.global.js", global: null },
  { name: "countup", pkg: "countup.js", from: "dist/countUp.umd.js", global: "countUp" },

  {
    name: "tabulator",
    pkg: "tabulator-tables",
    from: "dist/js/tabulator.min.js",
    global: "Tabulator",
    internal: true,
  },

  { name: "penpal", pkg: "penpal", from: "dist/penpal.min.js", global: "Penpal", internal: true },

  {
    name: "html-to-image",
    pkg: "html-to-image",
    from: "dist/html-to-image.js",
    global: "htmlToImage",
    internal: true,
  },
];

rmSync(dest, { recursive: true, force: true });
const index = LIBS.map(({ name, pkg, from, global, internal }) => {
  const dir = resolve(root, "node_modules", pkg);
  const { version } = JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8"));
  const file = from.split("/").pop();
  mkdirSync(resolve(dest, `${name}@${version}`), { recursive: true });
  cpSync(resolve(dir, from), resolve(dest, `${name}@${version}`, file));
  return {
    name,
    version,
    file: `/page-libs/${name}@${version}/${file}`,
    kind: "script",
    global,
    ...(internal ? { internal: true } : {}),
  };
});
const json = JSON.stringify(index, null, 2) + "\n";
writeFileSync(resolve(dest, "index.json"), json);
const forAssistant = resolve(root, "../assistant/shuzi_assistant/page_kit");
mkdirSync(forAssistant, { recursive: true });
writeFileSync(resolve(forAssistant, "libs.json"), json);
console.log(
  "Page libraries prepared locally:",
  index.map((l) => `${l.name}@${l.version}`).join(", "),
);
