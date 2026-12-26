import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { inOpaqueSandbox } from "../../pev2-frame/guard";




const dir = fileURLToPath(new URL("../../public/vendor/pev2", import.meta.url));

function walk(d: string): string[] {
  return readdirSync(d).flatMap((name) => {
    const p = join(d, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const read = (p: string) => readFileSync(p, "utf8");
const textFiles = () =>
  (existsSync(dir) ? walk(dir) : []).filter((p) => /\.(html|js|css)$/.test(p));

describe("PEV2 离线页面（public/vendor/pev2）", () => {
  it("index.html 存在", () => {
    expect(existsSync(join(dir, "index.html"))).toBe(true);
  });

  it("index.html 引用的本地文件都存在", () => {
    const html = read(join(dir, "index.html"));
    const refs = [...html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref, "产物里只能引用本地相对路径").not.toMatch(/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i);
      expect(existsSync(join(dir, ref.split(/[?#]/)[0])), ref).toBe(true);
    }
  });

  it("index.html 用经典脚本、不带 crossorigin：不透明源的沙箱 iframe 里 module / CORS 请求会被拦", () => {
    const html = read(join(dir, "index.html"));
    expect(html).not.toMatch(/type\s*=\s*["']?module/i);
    expect(html).not.toMatch(/\bcrossorigin\b/i);
    expect(html).not.toMatch(/\brel\s*=\s*["']?modulepreload/i);
  });

  it("会触发网络加载的地方没有 http(s) 外链（命名空间 URI、许可证注释不算）", () => {
    const files = textFiles();
    expect(files.length).toBeGreaterThan(0);
    const loading: [string, RegExp][] = [
      ["src= / href= 指向外网", /\b(?:src|href)\s*=\s*["']?(?:https?:)?\/\/(?!localhost)/gi],
      ["CSS url(...) 指向外网", /url\(\s*["']?(?:https?:)?\/\/(?!localhost)/gi],
      ["@import 外网样式", /@import\s+(?:url\(\s*)?["']?(?:https?:)?\/\/(?!localhost)/gi],
      ["import ... from / import(...) 外网模块", /\b(?:from|import)\s*\(?\s*["'`]https?:\/\//gi],
      ["fetch(...) 外网", /\bfetch\(\s*["'`]https?:\/\/(?!localhost)/gi],
    ];
    const found: string[] = [];
    for (const f of files) {
      const text = read(f);
      for (const [what, re] of loading) {
        for (const m of text.matchAll(re))
          found.push(`${f.slice(dir.length + 1)}: ${what}: ${m[0]}`);
      }
    }
    expect(found).toEqual([]);
  });



  it("产物里有不透明源的检查（不在沙箱里就不收消息）", () => {
    const js = textFiles().filter((p) => p.endsWith(".js"));
    expect(js.length).toBeGreaterThan(0);
    const bundle = js.map(read).join("\n");

    expect(bundle).toMatch(/\(\s*window\.origin\s*,\s*self\.origin\s*\)\s*\?/);
    expect(bundle).toMatch(/={3}\s*[`"']null[`"']\s*&&\s*\w+\s*={3}\s*[`"']null[`"']/);
  });

  it("index.html 带 connect-src 'none' 的 CSP（纵深防御：sandbox / frame-ancestors 在 nginx 的响应头里）", () => {
    const html = read(join(dir, "index.html"));
    expect(html).toMatch(
      /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*connect-src 'none'/,
    );
  });
});

describe("inOpaqueSandbox：只有不透明源才收 pev2:show", () => {
  it('sandbox 不带 allow-same-origin：window.origin 与 self.origin 都是 "null"', () => {
    expect(inOpaqueSandbox("null", "null")).toBe(true);
  });

  it("被别站不带 sandbox 嵌入、或开发服务器直接打开：源是我们的，不收", () => {
    expect(inOpaqueSandbox("https://shuzi.example", "https://shuzi.example")).toBe(false);
    expect(inOpaqueSandbox("null", "https://shuzi.example")).toBe(false);
    expect(inOpaqueSandbox("", "")).toBe(false);
  });
});
