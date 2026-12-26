import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { DIRECT_FETCH_SITES, NON_LITERAL_URL_SITES, classifyEndpoint } from "./api/registry";
import { IMPORT_RE, exportedNames, outPath, resolveImport, stripComments } from "../tools/sync-lib";

const FRONTEND = join(__dirname, "..", "..");
const LIGHTDASH = join(FRONTEND, "lightdash");

function walk(dir: string, out: string[] = [], includeCss = false): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) continue;
    if (statSync(p).isDirectory()) walk(p, out, includeCss);
    else if (/\.(tsx?|jsx?)$/.test(name) || (includeCss && /\.css$/.test(name))) out.push(p);
  }
  return out;
}
const rel = (p: string) => relative(FRONTEND, p).split("\\").join("/");
const vendoredFiles = ["common", "formula", "frontend"].flatMap((d) =>
  walk(join(LIGHTDASH, d), [], true),
);
const vendored = vendoredFiles.filter((f) => !f.endsWith(".css"));



const SWALLOW_OK = new Set(["AiSlot", "VersionHistoryDisclosure"]);

const TYPE_ONLY = /^(string|null|undefined|URL)(\s*\|\s*(string|null|undefined|URL))*$/;




function urlExpressions(src: string): { templates: string[]; nonLiteral: number } {
  const templates: string[] = [];
  let nonLiteral = 0;
  for (const m of src.matchAll(/\burl\??:\s*/g)) {
    let i = m.index! + m[0].length;
    let depth = 0;
    let raw = "";
    const found: string[] = [];
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "`" || c === "'" || c === '"') {
        let text = "";
        let inner = 0;
        for (i++; i < src.length; i++) {
          const d = src[i];
          if (inner === 0 && d === c) break;
          if (c === "`" && d === "$" && src[i + 1] === "{") {
            inner++;
            i++;
            if (inner === 1) text += "*";
            continue;
          }
          if (inner > 0) {
            if (d === "{") inner++;
            else if (d === "}") inner--;
            continue;
          }
          text += d;
        }
        found.push(text);
        raw += "L";
        continue;
      }
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if ((c === "," || c === ";") && depth === 0) break;
      raw += c;
    }
    if (found.length === 0) {
      if (!TYPE_ONLY.test(raw.trim())) nonLiteral++;
      continue;
    }

    for (const text of found)
      if (text.startsWith("/") || text.startsWith("*"))
        templates.push(
          text
            .split("?")[0]
            .replace(/([^/])\*$/, "$1")
            .replace(/\/+$/, ""),
        );
  }
  return { templates, nonLiteral };
}

describe("上游接口全部有归属", () => {
  it("每个 lightdashApi 调用的路径都能在 registry.ts 找到规则", () => {
    const templates = new Set<string>();
    for (const f of vendored) {
      const src = readFileSync(f, "utf8");
      if (/lightdashApi(Stream)?\s*[<(]/.test(src))
        for (const t of urlExpressions(src).templates) templates.add(t);
    }
    expect(templates.size).toBeGreaterThan(100);
    const unknown = [...templates]
      .filter((t) => !classifyEndpoint(t, { includeTemplateOnly: true }))
      .sort();
    expect(unknown, "新出现的上游接口，先在 lightdash/adapter/api/registry.ts 分类").toEqual([]);
  });

  it("地址不是字面量的 lightdashApi 调用点都已登记（1a-1 终审 I1）", () => {
    const sites = vendored
      .filter((f) => {
        const src = readFileSync(f, "utf8");
        return /lightdashApi(Stream)?\s*[<(]/.test(src) && urlExpressions(src).nonLiteral > 0;
      })
      .map(rel)
      .sort();
    expect(sites).toEqual(Object.keys(NON_LITERAL_URL_SITES).sort());
  });

  it("绕开 lightdashApi 直接 fetch 的地方都已登记（1a-1 终审 I4）", () => {
    const sites = vendored
      .filter((f) => !/\.test\.tsx?$/.test(f))
      .filter((f) => /(?<![.\w])fetch\(/.test(stripComments(readFileSync(f, "utf8"))))
      .map(rel)
      .sort();
    expect(sites).toEqual(Object.keys(DIRECT_FETCH_SITES).sort());
  });
});

describe("边界规则", () => {
  it("宿主只从 @/lightdash/adapter 引用报表层", () => {
    const host = ["app", "components", "lib", "hooks"].flatMap((d) => walk(join(FRONTEND, d)));
    const bad = host.filter((f) =>
      [...readFileSync(f, "utf8").matchAll(IMPORT_RE)].some(
        (m) => /(^|\/)lightdash\//.test(m[1]) && m[1] !== "@/lightdash/adapter",
      ),
    );
    expect(bad.map(rel)).toEqual([]);
  });

  it("上游文件不 import 宿主；只有 SHUZI-SHIM / SHUZI-PATCH 文件可以 import 适配层", () => {
    const bad: string[] = [];


    // SHUZI-PATCH
    for (const f of vendored.filter((x) => !/\.test\.tsx?$/.test(x))) {
      const src = readFileSync(f, "utf8");
      const marked =
        src.includes("SHUZI-SHIM") || src.includes("SHUZI-PATCH") || src.includes("// SHUZI-I18N:");
      for (const m of stripComments(src).matchAll(IMPORT_RE)) {
        if (!m[1].startsWith("@/")) continue;
        if (
          src.includes("// SHUZI-I18N:") &&
          !src.includes("SHUZI-PATCH") &&
          !src.includes("SHUZI-SHIM") &&
          m[1] !== "@/lightdash/adapter/i18n"
        )
          bad.push(`${rel(f)} -> 非本地化接缝 ${m[1]}`);
        if (!(marked && m[1].startsWith("@/lightdash/adapter"))) bad.push(`${rel(f)} -> ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("每处渲染 Markdown 的上游代码都经 sanitizeMarkdown（1c 终审 C1：存储型 XSS / 外部请求）", () => {

    const VALUE_IMPORT =
      /^import\s+(?!type\b)[^;]*from\s+['"]@uiw\/react-(markdown-preview|md-editor)['"]/m;
    const bad = vendored
      .filter((f) => !/\.test\.tsx?$/.test(f))
      .filter((f) => VALUE_IMPORT.test(readFileSync(f, "utf8")))
      .filter((f) => !readFileSync(f, "utf8").includes("sanitizeMarkdown"))
      .map(rel);
    expect(bad).toEqual([]);
  });

  it("SHUZI-PATCH 与 UPSTREAM.md 的清单一致", () => {
    const patched = vendoredFiles
      .filter((f) => readFileSync(f, "utf8").includes("SHUZI-PATCH"))
      .map(rel)
      .sort();
    const doc = readFileSync(join(LIGHTDASH, "UPSTREAM.md"), "utf8");
    const listed = [...doc.split("## SHUZI-PATCH 清单")[1].matchAll(/^- `([^`]+)`/gm)]
      .map((m) => m[1])
      .sort();
    expect(patched).toEqual(listed);
  });

  it("upstream.json 的每个 override 在生成位置都是它的原样副本", () => {



    const { overrides } = JSON.parse(readFileSync(join(LIGHTDASH, "upstream.json"), "utf8")) as {
      overrides: Record<string, string>;
    };
    const drifted = Object.entries(overrides)
      .filter(
        ([boundary, source]) =>
          readFileSync(join(LIGHTDASH, outPath(boundary)), "utf8") !==
          readFileSync(join(LIGHTDASH, source), "utf8"),
      )
      .map(([boundary]) => boundary);
    expect(drifted).toEqual([]);
  });

  it("替身导出了上游从它那里 import 的每一个名字（Review Focus 2）", () => {
    const shims = new Map<string, Set<string>>();
    for (const f of vendored) {
      const src = readFileSync(f, "utf8");
      if (src.includes("SHUZI-SHIM")) shims.set(rel(f), new Set(exportedNames(src).names));
    }
    const exists = (p: string) => {
      try {
        return statSync(join(FRONTEND, "lightdash", p)).isFile();
      } catch {
        return false;
      }
    };
    const missing: string[] = [];
    for (const f of vendored) {
      const from = rel(f).replace(/^lightdash\//, "");
      for (const m of readFileSync(f, "utf8").matchAll(
        /import\s*\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g,
      )) {
        const r = resolveImport(from, m[2], exists);
        if (r.kind !== "file") continue;
        const names = shims.get("lightdash/" + r.path);
        if (!names) continue;
        for (const raw of m[1].split(",")) {
          const item = raw.trim();
          if (!item || item.startsWith("type ")) continue;
          const name = item.split(/\s+as\s+/)[0].trim();
          if (!names.has(name)) missing.push(`${from} 需要 ${r.path} 的 ${name}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("替身的值种类与用法相符：当 hook 调的是 hook 替身，当对象用的不是组件 / 函数替身（1a-1 终审 C1）", () => {
    const kinds = new Map<string, Map<string, string>>();
    for (const f of vendored) {
      const src = readFileSync(f, "utf8");
      if (!src.includes("SHUZI-SHIM")) continue;
      const k = new Map<string, string>();
      for (const m of src.matchAll(/export const (\w+) = (\w+);/g)) k.set(m[1], m[2]);
      const d = src.match(/export default (\w+);/);
      if (d) k.set("default", d[1]);
      kinds.set(rel(f), k);
    }
    const exists = (p: string) => {
      try {
        return statSync(join(FRONTEND, "lightdash", p)).isFile();
      } catch {
        return false;
      }
    };
    const bad: string[] = [];
    for (const f of vendored) {
      const src = readFileSync(f, "utf8");
      if (src.includes("SHUZI-SHIM")) continue;
      const from = rel(f).replace(/^lightdash\//, "");
      for (const m of src.matchAll(
        /import\s+(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*['"](\.[^'"]+)['"]/g,
      )) {
        const r = resolveImport(from, m[3], exists);
        if (r.kind !== "file") continue;
        const k = kinds.get("lightdash/" + r.path);
        if (!k) continue;
        const bindings: [string, string][] = [];
        if (m[1]) bindings.push(["default", m[1]]);
        for (const raw of (m[2] ?? "").split(",")) {
          const item = raw.trim();
          if (!item || item.startsWith("type ")) continue;
          const [name, local = name] = item.split(/\s+as\s+/).map((x) => x.trim());
          bindings.push([name, local]);
        }
        for (const [name, local] of bindings) {
          const kind = k.get(name);
          if (!kind) continue;
          if (/^use[A-Z0-9]/.test(local) && kind !== "inertHook")
            bad.push(`${from}: ${local}() 是 hook，替身却是 ${kind}（${r.path}）`);
          if (
            ["inertComponent", "inertFunction"].includes(kind) &&
            new RegExp(`\\b${local}\\s*(\\.[A-Za-z_]|\\[)`).test(stripComments(src))
          )
            bad.push(`${from}: ${local} 被当对象用，替身却是 ${kind}（${r.path}）`);


          if (kind === "inertComponent" && !SWALLOW_OK.has(local) && src.includes(`</${local}>`))
            bad.push(`${from}: <${local}> 包着子元素，替身渲染 null 会把它们一起吞掉（${r.path}）`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
