


import { posix } from "node:path";
import { transformUiTranslations } from "./i18n-transform.ts";
import { transformReportHelpLinks } from "./report-help-transform.ts";
import { transformExplorePageOpening } from "./page-opening-transform.ts";

export const IMPORT_RE = /(?:from\s+|import\s*\(\s*|import\s+|require\s*\(\s*)['"]([^'"]+)['"]/g;

const ALIASES: Record<string, string> = {
  "@lightdash/common": "common/src/index.ts",
  "@lightdash/formula": "formula/src/index.ts",
};
const COMMON_SRC = "@lightdash/common/src/";
const SUFFIXES = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"];
const PACKAGE_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

export type Resolved =
  | { kind: "file"; path: string; query: string }
  | { kind: "package"; name: string }
  | { kind: "missing"; spec: string };

export function packageName(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}


function plausible(spec: string): boolean {
  return !/\s|\$\{/.test(spec);
}

export function resolveImport(
  from: string,
  spec: string,
  exists: (p: string) => boolean,
): Resolved {
  const [bare, query = ""] = spec.split("?");
  if (ALIASES[bare]) return { kind: "file", path: ALIASES[bare], query };
  let base: string;
  if (bare.startsWith(COMMON_SRC)) base = "common/src/" + bare.slice(COMMON_SRC.length);
  else if (bare.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(from), bare));
  else return { kind: "package", name: packageName(bare) };
  for (const suffix of SUFFIXES) {
    if (exists(base + suffix)) return { kind: "file", path: base + suffix, query };
  }
  return { kind: "missing", spec };
}

export interface Closure {

  files: string[];

  boundary: Record<string, string[]>;

  packages: Record<string, number>;

  svgReact: string[];

  missing: string[];
}

const SCRIPT = /\.(tsx?|jsx?)$/;




export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const CSS_REFERENCES = [
  /composes:[^;]*?\sfrom\s+['"]([^'"]+)['"]/g,
  /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g,
  /url\(\s*['"]?(\.{1,2}\/[^'")]+)['"]?\s*\)/g,
];


export function cssReferences(css: string): string[] {
  const refs = new Set<string>();
  for (const re of CSS_REFERENCES) {
    for (const m of stripComments(css).matchAll(re)) {
      if (m[1].startsWith(".")) refs.add(m[1].split(/[?#]/)[0]);
    }
  }
  return [...refs];
}


export function inBoundary(p: string, stubs: string[]): boolean {
  return stubs.some((raw) => {
    const s = raw.replace(/\/+$/, "");
    return p === s || p.startsWith(s + "/");
  });
}

export function computeClosure(opts: {
  entries: string[];
  stubs: string[];


  passthrough?: string[];
  read: (p: string) => string;
  exists: (p: string) => boolean;
}): Closure {
  const files = new Set<string>();
  const boundary = new Map<string, Set<string>>();
  const packages = new Map<string, number>();
  const svgReact = new Set<string>();
  const missing = new Set<string>();
  const passthrough = new Set(opts.passthrough ?? []);
  const isStub = (p: string) => !passthrough.has(p) && inBoundary(p, opts.stubs);
  const stack = [...opts.entries];
  while (stack.length) {
    const file = stack.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    if (file.endsWith(".css")) {


      for (const spec of cssReferences(opts.read(file))) {
        const r = resolveImport(file, spec, opts.exists);
        if (r.kind === "file") stack.push(r.path);
        else missing.add(`${file} -> ${spec}`);
      }
      continue;
    }
    if (!SCRIPT.test(file)) continue;
    for (const match of stripComments(opts.read(file)).matchAll(IMPORT_RE)) {
      const spec = match[1];
      if (!plausible(spec)) continue;
      const r = resolveImport(file, spec, opts.exists);
      if (r.kind === "package") {
        if (PACKAGE_NAME.test(r.name)) packages.set(r.name, (packages.get(r.name) ?? 0) + 1);
      } else if (r.kind === "missing") {
        if (spec.startsWith(".")) missing.add(`${file} -> ${spec}`);
      } else if (isStub(r.path)) {
        const importers = boundary.get(r.path) ?? new Set<string>();
        importers.add(file);
        boundary.set(r.path, importers);
      } else {
        if (r.query === "react" && r.path.endsWith(".svg")) svgReact.add(r.path);
        stack.push(r.path);
      }
    }
  }
  const sorted = (xs: Iterable<string>) => [...xs].sort();
  return {
    files: sorted(files),
    boundary: Object.fromEntries(sorted(boundary.keys()).map((k) => [k, sorted(boundary.get(k)!)])),
    packages: Object.fromEntries(sorted(packages.keys()).map((k) => [k, packages.get(k)!])),
    svgReact: sorted(svgReact),
    missing: sorted(missing),
  };
}

export interface Exports {
  names: string[];
  hasDefault: boolean;
  starFrom: string[];


  enums?: Record<string, string>;
}

export function exportedNames(src: string): Exports {
  const names = new Set<string>();
  const decl =
    /export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|enum)\s+([A-Za-z_$][\w$]*)/g;
  for (const m of src.matchAll(decl)) names.add(m[1]);

  for (const m of src.matchAll(/export\s+(?:const|let|var)\s+(?:\{([^}]*)\}|\[([^\]]*)\])\s*=/g)) {
    for (const raw of (m[1] ?? m[2]).split(",")) {
      const item = raw.trim().replace(/^\.\.\./, "");
      if (!item) continue;
      const local = item.split(":").pop()!.split("=")[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(local)) names.add(local);
    }
  }
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const raw of m[1].split(",")) {
      const item = raw.trim();
      if (!item || item.startsWith("type ")) continue;
      const alias = item
        .split(/\s+as\s+/)
        .pop()!
        .trim();
      if (alias !== "default") names.add(alias);
    }
  }
  const enums: Record<string, string> = {};

  for (const m of src.matchAll(
    /^export\s+(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)\s*\{(?:[^{}\n]*\}|[\s\S]*?\n\})/gm,
  ))
    enums[m[1]] = m[0];
  return {
    names: [...names].sort(),
    enums,
    hasDefault: /export\s+default\b/.test(src) || /export\s*\{[^}]*\bas\s+default\b/.test(src),
    starFrom: [...src.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
  };
}

export const SHIM_HEADER =
  "// @ts-nocheck\n" +
  "// SHUZI-SHIM: 由 lightdash/tools/sync.ts 生成。上游这个模块所属的功能不在本系统范围内，\n" +
  "// 整体替换为惰性实现。不要手改；需要真实行为时在 upstream.json 的 overrides 里换成手写实现。\n";



const SLICE_FILE = /Slice\.(tsx?|jsx?)$/;

export function generateShim(exp: Exports, path = ""): string {
  const slice = SLICE_FILE.test(path);
  const lines = [
    SHIM_HEADER,
    'import {\n  inertAction,\n  inertComponent,\n  inertConstant,\n  inertFunction,\n  inertHook,\n  inertReducer,\n  inertSlice,\n} from "@/lightdash/adapter/shims/inert";',
    "",
  ];
  const enums = exp.enums ?? {};
  for (const name of exp.names) {
    if (enums[name]) lines.push(enums[name]);
    else if (/^use[A-Z0-9]/.test(name)) lines.push(`export const ${name} = inertHook;`);
    else if (slice && /Slice$/.test(name)) lines.push(`export const ${name} = inertSlice;`);
    else if (/^[A-Z][A-Z0-9_]*$/.test(name) && /_|^[A-Z]{2,}$/.test(name))
      lines.push(`export const ${name} = inertConstant;`);
    else if (/^[A-Z]/.test(name)) lines.push(`export const ${name} = inertComponent;`);
    else if (slice) lines.push(`export const ${name} = inertAction;`);
    else lines.push(`export const ${name} = inertFunction;`);
  }
  if (exp.hasDefault) {
    const hook = /(^|\/)use[A-Z0-9][^/]*$/.test(path);
    lines.push(`export default ${slice ? "inertReducer" : hook ? "inertHook" : "inertComponent"};`);
  }
  return lines.join("\n") + "\n";
}

export const TS_NOCHECK = "// @ts-nocheck\n";

const ENV_VALUES: Record<string, string> = {
  DEV: '(process.env.NODE_ENV !== "production")',
  VITEST: "false",
  BASE_URL: '"/"',
};




export const DEFINES: Record<string, string> = {
  __APP_VERSION__: '"shuzi"',
  REACT_QUERY_DEVTOOLS_ENABLED: "false",
};


export function viteDefineKeys(src: string): string[] {
  const start = src.search(/\bdefine\s*:\s*\{/);
  if (start < 0) return [];
  const keys: string[] = [];
  let i = src.indexOf("{", start) + 1;
  let depth = 1;
  let expectKey = true;
  while (i < src.length && depth > 0) {
    const c = src[i];
    if ("{([".includes(c)) {
      depth++;
      expectKey = false;
    } else if ("})]".includes(c)) depth--;
    else if (c === "," && depth === 1) expectKey = true;
    else if (depth === 1 && expectKey && /[A-Za-z_$]/.test(c)) {
      const name = /^[A-Za-z_$][\w$]*/.exec(src.slice(i))![0];
      if (/^\s*:/.test(src.slice(i + name.length))) keys.push(name);
      expectKey = false;
      i += name.length;
      continue;
    }
    i++;
  }
  return keys;
}

export function transformSource(path: string, src: string): string {
  if (!SCRIPT.test(path)) return src;
  let out = src.replace(/(['"])@tanstack\/react-query(?=\1|\/)/g, "$1@tanstack/react-query-v4");
  out = out.replace(/import\.meta\.env\.([A-Z_]+)\b/g, (whole, key: string) => {
    const value = ENV_VALUES[key];
    if (value === undefined) {
      throw new Error(
        `${path}: 未登记的 ${whole}——在 sync-lib.ts 的 ENV_VALUES 里给它一个明确的值，` +
          "不要让它在 Next 里悄悄变成 undefined",
      );
    }
    return value;
  });
  out = out.replace(/(['"])([^'"]+)\.svg\?react\1/g, "$1$2.svg.react$1");
  for (const [key, value] of Object.entries(DEFINES))
    out = out.replace(new RegExp(`(?<![\\w$.])${key.replace(/\$/g, "\\$")}(?![\\w$])`, "g"), value);
  return transformExplorePageOpening(
    path,
    transformReportHelpLinks(
      path,
      transformUiTranslations(path, out.startsWith(TS_NOCHECK) ? out : TS_NOCHECK + out),
    ),
  );
}

export function outPath(upstreamPath: string): string {
  return upstreamPath.replace(/^(frontend|common|formula|backend)\/src\//, "$1/");
}


export const BACKEND_PACKAGES = ["@lightdash/common", "lodash"];






export function checkBackendFiles(
  files: string[],
  read: (p: string) => string,
  exists: (p: string) => boolean,
): string[] {
  const errors: string[] = [];
  const listed = new Set(files);
  for (const f of files) {
    if (!f.startsWith("backend/src/")) errors.push(`${f}：不在 backend/src/ 下`);
    if (/(^|\/)ee\//.test(f)) errors.push(`${f}：在 ee/ 里（企业许可），不得引入`);
    if (!exists(f)) {
      errors.push(`${f}：上游没有这个文件`);
      continue;
    }
    for (const match of stripComments(read(f)).matchAll(IMPORT_RE)) {
      const spec = match[1];
      if (!spec.startsWith(".")) {
        if (!BACKEND_PACKAGES.includes(packageName(spec))) errors.push(`${f}：导入了 ${spec}`);
        continue;
      }
      const r = resolveImport(f, spec, exists);
      if (r.kind !== "file" || !listed.has(r.path)) {
        errors.push(`${f}：导入了白名单外的 ${spec}`);
        continue;
      }
      if (r.path.endsWith(".mock.ts") && !f.endsWith(".test.ts"))
        errors.push(`${f}：只有测试能导入 ${spec}`);
    }
  }
  return errors;
}
