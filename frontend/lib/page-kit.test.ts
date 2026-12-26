import { describe, expect, it } from "vitest";

import {
  buildCsp,
  componentsOf,
  DEFAULT_SOURCES,
  isHostname,
  missingStyle,
  sourcesFrom,
  styleOf,
  usesComponents,
} from "./page-kit";

const ORIGIN = "https://shuzi.example";

describe("buildCsp", () => {
  it("只放开脚本、样式、字体的来源，别的指令原样", () => {
    const csp = buildCsp(ORIGIN, ["cdn.jsdelivr.net"]);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(
      `script-src 'unsafe-inline' ${ORIGIN}/page-libs/ ${ORIGIN}/page-kit/ https://cdn.jsdelivr.net`,
    );
    expect(csp).toContain(`style-src 'unsafe-inline' ${ORIGIN}/page-kit/ https://cdn.jsdelivr.net`);
    expect(csp).toContain(`font-src data: ${ORIGIN}/page-kit/ https://cdn.jsdelivr.net`);
    expect(csp).toContain("img-src data: blob:");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toContain("connect-src");
  });
  it("不是主机名的来源丢掉，不进 CSP", () => {
    const csp = buildCsp(ORIGIN, ["https://x.com/a", "*.x.com", "a b", "ok.example.com"]);
    expect(csp).toContain("https://ok.example.com");
    expect(csp).not.toMatch(/x\.com/);
  });
  it("没有名单时只有平台自己的地址", () => {
    expect(buildCsp(ORIGIN, [])).toContain(
      `script-src 'unsafe-inline' ${ORIGIN}/page-libs/ ${ORIGIN}/page-kit/;`,
    );
  });
});

describe("isHostname", () => {
  it.each(["cdn.jsdelivr.net", "a-b.example.co", ...DEFAULT_SOURCES])("%s 是主机名", (v) =>
    expect(isHostname(v)).toBe(true),
  );
  it.each(["https://a.com", "a.com/x", "*.a.com", "a.com:8080", "a b", "", "localhost", "A.com"])(
    "%s 不是",
    (v) => expect(isHostname(v)).toBe(false),
  );
});

describe("styleOf", () => {
  const known = ["light", "dark-board", "business-blue", "ink-copper"];
  it.each([
    ['<html data-style="dark-board"><body></body></html>', "dark-board"],
    ["<!doctype html><HTML lang=\"zh\" data-style='ink-copper'>", "ink-copper"],
    ['<html data-style="nope">', "light"],
    ["<div>只有片段</div>", "light"],
    ['<div data-style="dark-board">不在根元素上的不算</div>', "light"],
  ])("%s → %s", (html, want) => expect(styleOf(html, known)).toBe(want));

  it("声明了这一版没有的风格才提示；认识的、没声明的、清单没读到的都不提示", () => {
    expect(missingStyle('<html data-style="gone-blue">', known)).toBe("gone-blue");
    expect(missingStyle('<html data-style="light">', known)).toBeNull();
    expect(missingStyle("<html><body></body></html>", known)).toBeNull();
    expect(missingStyle('<html data-style="gone-blue">', [])).toBeNull();
  });
});

describe("sourcesFrom", () => {
  it("助手不可用 / 旧版助手没有这个字段：没有名单，页面只用平台托管的库", () => {
    expect(sourcesFrom(undefined)).toEqual([]);
    expect(sourcesFrom({})).toEqual([]);
  });
  it("有就原样用，形状不对的项丢掉", () => {
    expect(sourcesFrom({ page_sources: ["unpkg.com", "https://x.com"] })).toEqual(["unpkg.com"]);
  });
});

describe("componentsOf：页面里用到了哪些组件", () => {
  const known = [
    { id: "kpi", version: 1, libs: [] },
    { id: "trend", version: 1, libs: ["echarts"] },
  ];
  it('认 data-sz="编号@版本"，去重，按平台清单的顺序', () => {
    const html = `<section data-sz='trend@1'></section><section data-sz="kpi@1"></section><section data-sz="trend@1"></section>`;
    expect(componentsOf(html, known).map((c) => `${c.id}@${c.version}`)).toEqual([
      "kpi@1",
      "trend@1",
    ]);
  });
  it("平台没有的组件 / 版本、没写版本的不算（由运行层在那张图卡上报错）", () => {
    expect(
      componentsOf(
        `<i data-sz="trend@9"></i><i data-sz="gauge@1"></i><i data-sz="kpi"></i>`,
        known,
      ),
    ).toEqual([]);
  });
  it("usesComponents：只要写了 data-sz 就算（哪怕都不认识）", () => {
    expect(usesComponents(`<i data-sz="gauge@1"></i>`)).toBe(true);
    expect(usesComponents(`<section data-card="a"></section>`)).toBe(false);
  });
});
