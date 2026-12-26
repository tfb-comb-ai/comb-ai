




import { execFileSync } from "node:child_process";
import { builtinModules } from "node:module";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import {
  checkBackendFiles,
  computeClosure,
  DEFINES,
  exportedNames,
  generateShim,
  inBoundary,
  outPath,
  resolveImport,
  transformSource,
  viteDefineKeys,
  type Exports,
} from "./sync-lib.ts";

const { values } = parseArgs({
  options: { out: { type: "string" }, cache: { type: "string" } },
});
if (!values.out) throw new Error("缺少 --out");
const here = dirname(new URL(import.meta.url).pathname);
const config = JSON.parse(readFileSync(join(here, "..", "upstream.json"), "utf8"));
const out = resolve(values.out);
const cache = resolve(values.cache ?? join(tmpdir(), `lightdash-${config.tag}`));


if (!existsSync(join(cache, ".git"))) {
  execFileSync("git", [
    "clone",
    "-q",
    "--depth",
    "1",
    "--branch",
    config.tag,
    "--filter=blob:none",
    "--sparse",
    config.repo,
    cache,
  ]);
  execFileSync("git", [
    "-C",
    cache,
    "sparse-checkout",
    "set",
    "packages/frontend",
    "packages/common",
    "packages/formula",
  ]);
}

const backendFiles: string[] = config.backendFiles ?? [];
const backendDirs = [...new Set(backendFiles.map((f) => `packages/${dirname(f)}`))];
if (backendDirs.length)
  execFileSync("git", ["-C", cache, "sparse-checkout", "add", ...backendDirs]);
const commit = execFileSync("git", ["-C", cache, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const pkgRoot = join(cache, "packages");
const read = (p: string) => readFileSync(join(pkgRoot, p), "utf8");

const exists = (p: string) => {
  try {
    return statSync(join(pkgRoot, p)).isFile();
  } catch {
    return false;
  }
};



const grammarDir = join(pkgRoot, "formula/src/grammar");
const { default: peggy } = await import("peggy");
writeFileSync(
  join(grammarDir, "parser.js"),
  peggy.generate(readFileSync(join(grammarDir, "formula.pegjs"), "utf8"), {
    output: "source",
    format: "es",
  }),
);


const unknownDefines = viteDefineKeys(read("frontend/vite.config.ts")).filter(
  (k) => !(k in DEFINES),
);
if (unknownDefines.length)
  throw new Error(
    "上游 vite.config.ts 的 define 有未登记的全局量，先在 sync-lib.ts 的 DEFINES 里给值：" +
      unknownDefines.join(", "),
  );



const isPath = (p: string) => {
  try {
    statSync(join(pkgRoot, p));
    return true;
  } catch {
    return false;
  }
};
const passthrough: string[] = config.passthrough ?? [];
for (const entry of config.entries) {
  if (!exists(entry)) throw new Error(`入口在上游不存在：${entry}`);
}
for (const stub of config.stubs) {
  if (!isPath(stub.replace(/\/+$/, ""))) throw new Error(`替身边界在上游不存在：${stub}`);
}
for (const p of passthrough) {
  if (!exists(p)) throw new Error(`passthrough 文件在上游不存在：${p}`);
  if (!inBoundary(p, config.stubs)) throw new Error(`passthrough 不在任何替身边界内（多余）：${p}`);
}
for (const [boundary, override] of Object.entries(config.overrides as Record<string, string>)) {
  if (!exists(boundary)) throw new Error(`overrides 的上游模块不存在：${boundary}`);
  if (!readFileSync(resolve(here, "..", override), "utf8").includes("SHUZI-SHIM"))
    throw new Error(`手写替身必须带 SHUZI-SHIM 标记：${override}`);
}
const closure = computeClosure({
  entries: config.entries,
  stubs: config.stubs,
  passthrough,
  read,
  exists,
});
if (closure.missing.length) {
  throw new Error("上游有解析不到的相对导入，拒绝落地：\n" + closure.missing.join("\n"));
}




const eeLeak = closure.files.filter(
  (f) => (f.startsWith("frontend/src/ee/") && !passthrough.includes(f)) || f.startsWith("backend/"),
);
if (eeLeak.length)
  throw new Error("闭包里出现前端 ee/ 或后端文件（不得引入）：\n" + eeLeak.join("\n"));

const backendErrors = checkBackendFiles(backendFiles, read, exists);
if (backendErrors.length) throw new Error("backendFiles 不合格：\n" + backendErrors.join("\n"));

for (const dir of new Set(closure.files.map((f) => f.match(/^(.*?\/ee)\//)?.[1]).filter(Boolean))) {
  const licenses = readdirSync(join(pkgRoot, dir!)).filter((n) => /^licen[cs]e/i.test(n));
  if (licenses.length)
    throw new Error(`${dir} 下有单独的许可证文件，重新评估后再引入：${licenses}`);
}


for (const dir of ["common", "formula", "frontend", "backend"])
  rmSync(join(out, dir), { recursive: true, force: true });
const write = (rel: string, content: string | Buffer) => {
  const target = join(out, rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
};
const files = new Set<string>(closure.files);
for (const extra of config.extraFiles) files.add(extra);
for (const f of backendFiles) files.add(f);
const testPackageNames = new Set<string>();
if (config.commonTests) {

  for (const f of closure.files) {
    const test = f.replace(/\.ts$/, ".test.ts");
    if (f.startsWith("common/src/") && test !== f && exists(test)) {
      const deps = computeClosure({
        entries: [test],
        stubs: config.stubs,
        passthrough,
        read,
        exists,
      });
      for (const d of deps.files) if (d.startsWith("common/src/")) files.add(d);

      for (const name of Object.keys(deps.packages)) testPackageNames.add(name);
    }
  }
}
for (const f of [...files].sort()) {
  const isText = /\.(tsx?|jsx?|css|json|svg)$/.test(f);
  write(outPath(f), isText ? transformSource(f, read(f)) : readFileSync(join(pkgRoot, f)));
}


const { transform } = await import("@svgr/core");
for (const svg of closure.svgReact) {
  const code = await transform(
    read(svg),
    { plugins: ["@svgr/plugin-jsx"], jsxRuntime: "automatic" },
    { componentName: "SvgComponent" },
  );
  write(
    outPath(svg) + ".react.tsx",
    "// @ts-nocheck\n// SHUZI-SHIM: 由 sync.ts 用 @svgr/core 从上游 svg 生成\n" + code,
  );
}


const collect = (file: string, seen = new Set<string>()): Exports => {
  seen.add(file);
  const own = exportedNames(read(file));
  const names = new Set(own.names);
  const enums = { ...own.enums };
  for (const spec of own.starFrom) {
    const r = resolveImport(file, spec, exists);
    if (r.kind === "file" && !seen.has(r.path)) {
      const sub = collect(r.path, seen);
      for (const n of sub.names) names.add(n);
      Object.assign(enums, sub.enums);
    }
  }
  return { names: [...names].sort(), enums, hasDefault: own.hasDefault, starFrom: [] };
};
const shims: string[] = [];
for (const boundary of Object.keys(closure.boundary)) {
  if (!/\.(tsx?|jsx?)$/.test(boundary)) continue;
  const override = config.overrides[boundary];
  write(
    outPath(boundary),
    override
      ? readFileSync(resolve(here, "..", override), "utf8")
      : generateShim(collect(boundary), boundary),
  );
  shims.push(outPath(boundary));
}


copyFileSync(join(cache, "LICENSE"), join(out, "LICENSE"));
const upstreamDeps: Record<string, string> = {};
for (const p of ["frontend", "common", "formula"]) {
  const pkg = JSON.parse(read(`${p}/package.json`));
  Object.assign(upstreamDeps, pkg.devDependencies ?? {}, pkg.dependencies ?? {});
}
const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const wanted = [...Object.keys(closure.packages), ...config.extraPackages].filter(
  (n) => !builtins.has(n) && !n.startsWith("@lightdash/") && !config.shimmedPackages.includes(n),
);
const packages: Record<string, string> = {};
const unknownVersionPackages: string[] = [];
for (const name of [...new Set(wanted)].sort()) {
  if (upstreamDeps[name]) packages[name] = upstreamDeps[name];
  else unknownVersionPackages.push(name);
}
const testPackages: Record<string, string> = {};
for (const name of [...testPackageNames].sort()) {
  if (packages[name] || builtins.has(name) || name.startsWith("@lightdash/")) continue;
  if (name === "vitest" || config.shimmedPackages.includes(name)) continue;
  if (upstreamDeps[name]) testPackages[name] = upstreamDeps[name];
  else unknownVersionPackages.push(name);
}
const manifest = {
  tag: config.tag,
  commit,
  files: [...files].sort().map(outPath),
  boundaryShims: shims.sort(),
  svgComponents: closure.svgReact.map((s) => outPath(s) + ".react.tsx"),
  packages,
  testPackages,
  unknownVersionPackages,
  shimmedPackages: config.shimmedPackages,
};
write("VENDOR-MANIFEST.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(
  `lightdash ${config.tag} (${commit.slice(0, 7)}): ${manifest.files.length} 个文件，` +
    `${shims.length} 个边界替身，${Object.keys(packages).length} 个依赖` +
    (unknownVersionPackages.length
      ? `；无上游版本（多为纯类型包）：${unknownVersionPackages.join(", ")}`
      : ""),
);
