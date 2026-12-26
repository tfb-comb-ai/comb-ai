import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, render, tokens, weekTokens } from "../scripts/gen-color-schemes.mjs";
import week from "./comb-week.json";
import { COLOR_SCHEME_GROUPS, COLOR_SCHEMES } from "./color-schemes.gen";
import src from "./color-schemes.src.json";

const LOCALES = ["zh-CN", "en", "ja", "ko", "fr", "de", "es", "pt-BR"];
const hostText = (locale: string) =>
  JSON.parse(readFileSync(`i18n/locales/${locale}/host.json`, "utf8")) as Record<string, string>;

type Palette = Record<string, string>;
type Entry = { id: string; family: string; light: Palette; dark: Palette };
const schemes = src.schemes as unknown as Entry[];

describe("配色方案", () => {
  it("仓库里的生成物和来源一致（改了 color-schemes.src.json 要重新跑生成器）", () => {
    const { css, ts } = render();
    expect(readFileSync("app/color-schemes.css", "utf8")).toBe(css);
    expect(readFileSync("lib/color-schemes.gen.ts", "utf8")).toBe(ts);
  });

  it("每套方案都有浅色和深色两块令牌，且不和别的方案同名", () => {
    const css = readFileSync("app/color-schemes.css", "utf8");
    expect(new Set(COLOR_SCHEMES.map((c) => c.id)).size).toBe(COLOR_SCHEMES.length);
    for (const { id } of COLOR_SCHEMES) {
      expect(css, id).toContain(`html:root[data-scheme="${id}"][data-theme] {`);
      expect(css, id).toContain(`html:root.dark[data-scheme="${id}"][data-theme] {`);
    }
  });

  it("每套方案都指向存在的分组和设计风格，名称里没有项目内部代号", () => {
    const groups = new Set(COLOR_SCHEME_GROUPS.map((g) => g.id));
    for (const item of COLOR_SCHEMES) {
      expect(groups.has(item.group), item.id).toBe(true);
      expect(["minimal", "apple", "classic"]).toContain(item.theme);
      expect(item.name).not.toMatch(/hex/i);
    }
    for (const g of COLOR_SCHEME_GROUPS) expect(g.name).not.toMatch(/hex/i);
  });

  it("方案和分组的名称在八个语种里都有译文（translateHostText 找不到键会静默回退成中文）", () => {
    const zh = hostText("zh-CN");
    const keyOf = new Map(Object.entries(zh).map(([key, text]) => [text, key]));
    const names = [...COLOR_SCHEMES.map((c) => c.name), ...COLOR_SCHEME_GROUPS.map((g) => g.name)];
    for (const locale of LOCALES) {
      const dict = hostText(locale);
      for (const name of names) {
        const key = keyOf.get(name);
        expect(key, `${name} 缺 zh-CN 键`).toBeTruthy();
        expect(dict[key as string], `${locale}: ${name}`).toBeTruthy();
      }
    }
  });


  const ORIGINAL_AS_IS = new Set([
    "original-apple/light warn/card",
    "original-apple/light sbmfg/sb",
    "original-classic/light warn/card",
  ]);
  it("文字对比度达标（原版原样保留的三处除外）", () => {
    const failures: string[] = [];
    for (const s of schemes) {
      for (const mode of ["light", "dark"] as const) {
        const t = s[mode];
        const check = (name: string, a: string, b: string) => {
          const key = `${s.id}/${mode} ${name}`;
          if (contrast(a, b) < 4.5 && !ORIGINAL_AS_IS.has(key))
            failures.push(`${key} ${a} on ${b} = ${contrast(a, b).toFixed(2)}`);
        };
        check("fg/bg", t.fg, t.bg);
        check("fg/card", t.fg, t.card);
        check("mfg/bg", t.mfg, t.bg);
        check("mfg/card", t.mfg, t.card);
        check("afg/accent", t.afg, t.accent);
        check("ok/card", t.ok, t.card);
        check("warn/card", t.warn, t.card);
        check("bad/card", t.bad, t.card);
        check("primary/card", t.primary, t.card);
        if (s.family === "vivid") {
          for (const end of ["g1", "g2"]) check(`gfg/${end}`, t.gfg, t[end]);
          for (const end of ["b1", "b2"]) {
            check(`bfg/${end}`, t.bfg, t[end]);
            check(`bmfg/${end}`, t.bmfg, t[end]);
          }
          for (const end of ["sb1", "sb2"]) {
            check(`sbfg/${end}`, t.sbfg, t[end]);
            check(`sbmfg/${end}`, t.sbmfg, t[end]);
          }
          for (const end of ["act1", "act2"]) check(`sbactfg/${end}`, t.sbactfg, t[end]);
        } else if (s.family === "flat") {
          check("pfg/primary", t.pfg, t.primary);
          check("sbfg/sb", t.sbfg, t.sb);
          check("sbmfg/sb", t.sbmfg, t.sb);
          check("sbactfg/sbact", t.sbactfg, t.sbact);
        } else {
          check("pfg/primary", t.pfg, t.primary);
          check("fg/sb", t.fg, t.sb);
          check("mfg/sb", t.mfg, t.sb);
          check("afg/sbaccent", t.afg, t.sbaccent);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("生成的前景/底令牌对（按钮字、标记字）文字对比度 ≥4.5", () => {
    const pairs = [
      ["--primary-foreground", "--primary"],
      ["--signal-foreground", "--signal"],
      ["--sidebar-primary-foreground", "--sidebar-primary"],
      ["--warning-foreground", "--background"],
      ["--success-foreground", "--background"],
    ] as const;
    const hex = /^#[0-9a-f]{6}$/i;
    const failures: string[] = [];
    for (const s of schemes) {
      for (const mode of ["light", "dark"] as const) {
        const v = tokens(s, mode);
        for (const [a, b] of pairs) {
          if (!hex.test(v[a]) || !hex.test(v[b])) continue;
          if (contrast(v[a], v[b]) < 4.5)
            failures.push(`${s.id}/${mode} ${a} on ${b} = ${contrast(v[a], v[b]).toFixed(2)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });


  it("每周配色七天浅深两套：正文、次要文字、按钮、侧栏、状态色对比度 ≥4.5", () => {
    const pairs = [
      ["--foreground", "--background"],
      ["--foreground", "--card"],
      ["--muted-foreground", "--background"],
      ["--muted-foreground", "--card"],
      ["--muted-foreground", "--muted"],
      ["--primary-foreground", "--primary"],
      ["--accent-foreground", "--accent"],
      ["--secondary-foreground", "--secondary"],
      ["--sidebar-foreground", "--sidebar"],
      ["--sidebar-primary-foreground", "--sidebar-primary"],
      ["--sidebar-accent-foreground", "--sidebar-accent"],
      ["--destructive", "--card"],
      ["--warning-foreground", "--background"],
      ["--success-foreground", "--background"],
    ] as const;
    const failures: string[] = [];
    for (const day of week) {
      for (const mode of ["light", "dark"] as const) {
        const v = weekTokens(day[mode]);
        for (const [a, b] of pairs) {
          const c = contrast(v[a], v[b]);
          if (!(c >= 4.5)) failures.push(`${day.name}/${mode} ${a} on ${b} = ${c.toFixed(2)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("每周配色的背景强度用当天的 mix：每天的令牌里各自是交付的值，背景四团光按它混", () => {
    const css = readFileSync("app/color-schemes.css", "utf8");
    for (const day of week)
      for (const mode of ["light", "dark"] as const) {
        const head = `html:root${mode === "dark" ? ".dark" : ""}[data-scheme="week"][data-comb-day="${day.weekday}"][data-theme],`;
        const block = css.slice(css.indexOf(head), css.indexOf("}", css.indexOf(head)));
        expect(block, `${day.name}/${mode}`).toContain(`--comb-mix: ${day[mode].mix};`);
      }
    const body = css.slice(css.indexOf('html:root[data-scheme^="week"][data-theme] body {'));
    expect(body.slice(0, body.indexOf("}"))).toContain(
      "color-mix(in srgb, var(--comb-m0) calc(100% * var(--comb-mix)), transparent)",
    );
    expect(new Set(week.map((d) => d.light.mix)).size).toBeGreaterThan(1);
  });
});
