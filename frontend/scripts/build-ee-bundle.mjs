#!/usr/bin/env node









import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";

const dir = resolve(process.argv[2] ?? "");
const ee = join(dir, "ee");
statSync(join(ee, "index.ts"));

const keep = (id) => id.startsWith(".") || id.startsWith("@/ee/") || id.startsWith("/");
process.chdir(dir);
const out = await build({
  configFile: false,
  logLevel: "warn",
  root: dir,
  resolve: { alias: [{ find: /^@\/ee\//, replacement: `${ee}/` }] },
  build: {
    write: false,
    minify: true,
    sourcemap: false,
    lib: { entry: join(ee, "index.ts"), formats: ["es"], fileName: () => "ee.js" },
    rolldownOptions: {
      external: (id) => !keep(id),

      output: {
        codeSplitting: false,
        minify: true,
        comments: { legal: false, annotation: false, jsdoc: false },
      },
    },
  },
});
const chunks = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output);
if (chunks.length !== 1 || chunks[0].type !== "chunk") {
  throw new Error(`ee 应该打成一个文件，实际：${chunks.map((c) => c.fileName).join(", ")}`);
}
const code = chunks[0].code;
const sha256 = createHash("sha256").update(code).digest("hex");
const file = `ee.${sha256.slice(0, 16)}.js`;

for (const name of readdirSync(ee)) rmSync(join(ee, name), { recursive: true, force: true });
const banner =
  "// 梳子商业版组件（预编译产物，许可见 LICENSE）；由 scripts/build-ee-bundle.mjs 生成，勿手改\n";
writeFileSync(join(ee, file), banner + code);
writeFileSync(join(ee, "index.js"), `${banner}import "./${file}";\n`);
writeFileSync(join(ee, "index.d.ts"), `${banner}export {};\n`);
writeFileSync(
  join(ee, "manifest.json"),
  JSON.stringify(
    {
      file,
      sha256: createHash("sha256")
        .update(readFileSync(join(ee, file)))
        .digest("hex"),
    },
    null,
    2,
  ) + "\n",
);
console.log(`ee bundle: ${file} (${code.length} bytes)`);
