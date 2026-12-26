// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import type { NativeQueryRequest, NativeQueryResult } from "@/lib/contracts.gen";
import { withComponents } from "./data-app";
import { formatAmount, formatPercent } from "./format";
import {
  buildOfflinePage,
  fetchAssets,
  fetchPlatformText,
  inlineFonts,
  pageAssets,
  type OfflineInput,
} from "./page-export";

const ECHARTS = "/page-libs/echarts@5.6.0/echarts.min.js";
const CDN = "https://cdn.jsdelivr.net/npm/some-lib@1.0.0/dist/lib.min.js";
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Inter";

const PAGE = `<!doctype html><html data-style="light"><head><meta charset="utf-8"><title>经营看板</title>
<script src="${ECHARTS}"></script>
<link rel="stylesheet" href="${FONT_CSS}">
<script src="${CDN}"></script>
</head><body class="sz-page"><main>
<section data-card="trend" data-card-title="趋势"><div id="c"></div></section></main>
<script>window.pageRan = true</script></body></html>`;

const REQUEST = {
  model_id: "m1",
  view: "sales",
  query: { measures: ["sales.gmv"], dimensions: ["sales.region"], limit: 5 },
} as unknown as NativeQueryRequest;
const RESULT = {
  annotation: {},
  data: [{ "sales.gmv": "86197.010000", "sales.region": "华东" }],
  release_id: "r1",
  snapshot_set_id: "s1",
} as unknown as NativeQueryResult;

const labels = {
  banner: "数据截至 2026-11-13 10:00（Asia/Shanghai）· 离线快照",
  noData: "离线文件里没有这次查询的数据",
  unsupported: "离线文件不支持下载和发邮件",
};

const input = (extra: Partial<OfflineInput> = {}): OfflineInput => ({
  html: PAGE,
  title: "经营看板",
  styleCss: ":root{--sz-bg:#fff}",
  themeJs: 'window.__shuziTheme={"color":["#111"]}',
  libs: [
    { address: ECHARTS, text: "window.echarts={init:function(){}}" },
    { address: FONT_CSS, text: "body{font-family:Inter}" },
    { address: CDN, text: "window.lib=1" },
  ],
  queries: [{ request: REQUEST, result: RESULT }],
  exportedAt: new Date("2026-11-13T02:00:00Z"),
  timezoneLabel: "Asia/Shanghai",
  locale: "zh-CN",
  labels,
  ...extra,
});

const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");


function runSdk(html: string) {
  const doc = parse(html);
  const script = doc.querySelector("script[data-shuzi-sdk]")!.textContent!;
  const win: Record<string, unknown> = {};
  new Function("window", "document", script)(win, doc);
  return win.shuzi as {
    canExport: boolean;
    locale: string;
    query: (request: unknown, options?: object) => Promise<NativeQueryResult>;
    download: (file: object) => Promise<unknown>;
    email: (mail: object) => Promise<unknown>;
    format: { amount: (v: unknown, s?: number) => string; percent: (v: unknown) => string };
    chart: (el: object) => unknown;
    onPermissionsChange: (fn: () => void) => () => void;
    onLocaleChange: (fn: () => void) => () => void;
  };
}

describe("buildOfflinePage：把库、风格、数据都写进一个文件", () => {
  it("页面里的外部脚本和样式换成内联：不再有 /page-libs/ 地址，也没有 src / link 指向外面", () => {
    const { html, missing } = buildOfflinePage(input());
    expect(missing).toEqual([]);
    expect(html).not.toContain("/page-libs/");
    expect(html).not.toContain("https://cdn.jsdelivr.net");
    expect(html).not.toContain("fonts.googleapis.com");
    const doc = parse(html);
    expect(doc.querySelectorAll("script[src]").length).toBe(0);
    expect(doc.querySelectorAll("link[href]").length).toBe(0);

    const texts = [...doc.querySelectorAll("script")].map((s) => s.textContent);
    expect(texts).toContain("window.echarts={init:function(){}}");
    expect(texts).toContain("window.lib=1");
    expect(doc.querySelector("style")!.textContent).toContain("--sz-bg");
    expect(html).toContain("body{font-family:Inter}");
  });

  it("正文里带 </script> 字样的库被转义：文档不被截断，脚本数量对得上", () => {
    const evil = 'var s="</script><p id=\\"leak\\">x</p>";window.lib=s;/* </SCRIPT> */';
    const { html } = buildOfflinePage(
      input({
        libs: [
          { address: ECHARTS, text: "window.echarts=1" },
          { address: FONT_CSS, text: "body{}/* </style><b id=leakcss> */" },
          { address: CDN, text: evil },
        ],
      }),
    );
    const doc = parse(html);

    expect(doc.querySelectorAll("script").length).toBe(6);
    expect(doc.getElementById("leak")).toBeNull();
    expect(doc.getElementById("leakcss")).toBeNull();

    expect(doc.querySelector('[data-card="trend"]')).not.toBeNull();
    expect(doc.body.classList.contains("sz-page")).toBe(true);

    expect(html).toContain("<\\/script");
  });

  it("取不到的库保留原来的标签，地址记进 missing（去重、按页面里的顺序）", () => {
    const { html, missing } = buildOfflinePage(
      input({
        html: PAGE + `<script src="${CDN}"></script>`,
        libs: [
          { address: ECHARTS, text: "window.echarts=1" },
          { address: FONT_CSS, text: null },
          { address: CDN, text: null },
        ],
      }),
    );
    expect(missing).toEqual([FONT_CSS, CDN]);
    const doc = parse(html);
    expect(doc.querySelector(`link[href="${FONT_CSS}"]`)).not.toBeNull();
    expect(doc.querySelectorAll(`script[src="${CDN}"]`).length).toBe(2);
    expect(doc.querySelector(`script[src="${ECHARTS}"]`)).toBeNull();
  });

  it("没列在 libs 里的地址（data: 等）原样不动，也不算没能内联；integrity / crossorigin 去掉、type 保留", () => {
    const { html, missing } = buildOfflinePage(
      input({
        html: `<html><body><script src="data:text/javascript,1"></script>
<script type="module" src="${CDN}" integrity="sha384-x" crossorigin="anonymous" defer></script></body></html>`,
        libs: [{ address: CDN, text: "export default 1" }],
      }),
    );
    expect(missing).toEqual([]);
    const doc = parse(html);
    expect(doc.querySelectorAll('script[src^="data:"]').length).toBe(1);
    const inlined = [...doc.querySelectorAll('script[type="module"]')][0]!;
    expect(inlined.textContent).toBe("export default 1");
    expect(inlined.hasAttribute("integrity")).toBe(false);
    expect(inlined.hasAttribute("crossorigin")).toBe(false);
  });

  it("没有平台的 CSP，也不带任何平台地址；页面自己的 charset / title 不重复加", () => {
    const { html } = buildOfflinePage(input());
    expect(html).not.toContain("Content-Security-Policy");
    expect(html).not.toContain("http://127.0.0.1");
    expect(html).not.toContain("localhost");
    const doc = parse(html);
    expect(doc.querySelectorAll("title").length).toBe(1);
    expect(doc.querySelectorAll("meta[charset]").length).toBe(1);
  });

  it("页面没写 title 时用导出的标题（要转义）；有 viewport 就用文件自己的", () => {
    const { html } = buildOfflinePage(
      input({ html: "<main data-card='a'></main>", title: "利润 <表> & 现金" }),
    );
    const doc = parse(html);
    expect(doc.title).toBe("利润 <表> & 现金");
    expect(doc.querySelector('meta[name="viewport"]')).not.toBeNull();
  });

  it("风格 CSS 和主题脚本在页面之前（页面里的脚本一执行就能用 __shuziTheme / shuzi）", () => {
    const { html } = buildOfflinePage(input());
    const at = (text: string) => html.indexOf(text);
    expect(at("--sz-bg")).toBeLessThan(at("__shuziTheme"));
    expect(at("__shuziTheme")).toBeLessThan(at('id="shuzi-snapshot"'));
    expect(at('id="shuzi-snapshot"')).toBeLessThan(at("data-shuzi-sdk"));
    expect(at("data-shuzi-sdk")).toBeLessThan(at("window.pageRan"));
  });

  it("<body> 开头有一行小字「数据截至 … · 离线快照」，文字转义、不参与排版（fixed）", () => {
    const { html } = buildOfflinePage(
      input({ labels: { ...labels, banner: "数据截至 <b>x</b> & 离线快照" } }),
    );
    const doc = parse(html);
    const banner = doc.querySelector("[data-shuzi-offline]") as HTMLElement;
    expect(banner.textContent).toBe("数据截至 <b>x</b> & 离线快照");
    expect(banner.parentElement).toBe(doc.body);
    expect(banner.style.position).toBe("fixed");

    expect(doc.body.firstElementChild).toBe(banner);
  });

  it('库的代码里有 "<body"（ECharts 就有）：小字照样插在页面的 <body> 后面，库的代码一字不改', () => {

    const lib = 'var t="<body style=\\"margin:0\\">";window.libOk=1;';
    const { html } = buildOfflinePage(
      input({
        html: '<html><head><script src="/page-libs/x@1/x.js"></script></head><body><p>正文</p></body></html>',
        libs: [{ address: "/page-libs/x@1/x.js", text: lib }],
      }),
    );
    expect(html).toContain(lib);
    expect(parse(html).body.firstElementChild?.hasAttribute("data-shuzi-offline")).toBe(true);
  });

  it("页面只是一段片段（没有 <body>）也有小字", () => {
    const { html } = buildOfflinePage(input({ html: "<main data-card='a'>x</main>" }));
    expect(parse(html).querySelector("[data-shuzi-offline]")).not.toBeNull();
  });

  it("快照放在 JSON 脚本里：值里带 </script>、<!-- 也不会截断文档，原样读得回来", () => {
    const nasty = {
      ...RESULT,
      data: [{ name: '</script><img src=x onerror="1">', note: "<!-- x", ls: "a b" }],
    } as unknown as NativeQueryResult;
    const { html } = buildOfflinePage(input({ queries: [{ request: REQUEST, result: nasty }] }));
    const doc = parse(html);
    expect(doc.querySelector("img")).toBeNull();
    const snapshot = JSON.parse(doc.getElementById("shuzi-snapshot")!.textContent!);
    expect(snapshot.queries[0].result).toEqual(nasty);
    expect(snapshot.exportedAt).toBe("2026-11-13T02:00:00.000Z");
    expect(snapshot.timezone).toBe("Asia/Shanghai");

    expect(doc.getElementById("shuzi-snapshot")!.outerHTML.slice(1)).not.toMatch(/<(?!\/script>)/);
  });
});

describe("离线 SDK：shuzi.query 读快照", () => {
  it("查过的请求 resolve 出同一份结果；请求的键顺序换了也算同一份；拿到的是副本", async () => {
    const shuzi = runSdk(buildOfflinePage(input()).html);
    const reordered = {
      view: "sales",
      query: { limit: 5, dimensions: ["sales.region"], measures: ["sales.gmv"] },
      model_id: "m1",
    };
    const got = await shuzi.query(reordered, { card: "trend" });
    expect(got).toEqual(RESULT);
    (got.data as unknown[]).push("改了");
    expect((await shuzi.query(REQUEST)).data).toHaveLength(1);
  });

  it("没查过的请求（数组顺序 / 值不一样）reject，话是调用处传进来的", async () => {
    const shuzi = runSdk(buildOfflinePage(input()).html);
    const other = { ...REQUEST, query: { ...REQUEST.query, limit: 6 } };
    await expect(shuzi.query(other)).rejects.toThrow(labels.noData);
    const swapped = {
      ...REQUEST,
      query: { ...REQUEST.query, measures: ["sales.gmv", "sales.n"] },
    };
    await expect(shuzi.query(swapped)).rejects.toThrow(labels.noData);
  });

  it("canExport = false；下载和发邮件都拒绝并说明；订阅类接口可以调用、不报错", async () => {
    const shuzi = runSdk(buildOfflinePage(input()).html);
    expect(shuzi.canExport).toBe(false);
    await expect(shuzi.download({ name: "a.csv", type: "text/csv", content: "x" })).rejects.toThrow(
      labels.unsupported,
    );
    await expect(shuzi.email({ subject: "x" })).rejects.toThrow(labels.unsupported);
    expect(() => shuzi.onPermissionsChange(() => {})()).not.toThrow();
    expect(() => shuzi.onLocaleChange(() => {})()).not.toThrow();
    expect(shuzi.locale).toBe("zh-CN");
  });

  it("shuzi.format 和在线页面、宿主的格式化逐字一致（共用同一段代码）", () => {
    const shuzi = runSdk(buildOfflinePage(input()).html);
    for (const v of ["86197.010000", "123456789012345678.129", "-0.5", "0", "-0.000"]) {
      expect(shuzi.format.amount(v)).toBe(formatAmount(v));
      expect(shuzi.format.amount(v, 2)).toBe(formatAmount(v, { scale: 2 }));
    }
    for (const v of ["0.0560", "0.053571428571", "-0.25"])
      expect(shuzi.format.percent(v)).toBe(formatPercent(v));
  });

  it("shuzi.chart 用页面里的 echarts 和风格主题（和在线页面同一段代码）", () => {
    const html = buildOfflinePage(input()).html;
    const doc = parse(html);
    const script = doc.querySelector("script[data-shuzi-sdk]")!.textContent!;
    const registered: string[] = [];
    const inits: unknown[][] = [];
    const win: Record<string, unknown> = {
      __shuziTheme: { color: ["#111"] },
      echarts: {
        registerTheme: (name: string) => registered.push(name),
        init: (...args: unknown[]) => (inits.push(args), { resize() {} }),
      },
    };
    new Function("window", "document", script)(win, doc);
    const el = {};
    (win.shuzi as { chart: (el: object) => unknown }).chart(el);
    expect(registered).toEqual(["shuzi"]);
    expect(inits[0]!.slice(0, 2)).toEqual([el, "shuzi"]);
  });

  it("没有快照元素（文件被改坏）也不抛：当没查过", async () => {
    const win: Record<string, unknown> = {};
    const doc = parse(buildOfflinePage(input()).html);
    const script = doc.querySelector("script[data-shuzi-sdk]")!.textContent!;
    doc.getElementById("shuzi-snapshot")!.remove();
    new Function("window", "document", script)(win, doc);
    await expect(
      (win.shuzi as { query: (r: unknown) => Promise<unknown> }).query(REQUEST),
    ).rejects.toThrow(labels.noData);
  });
});

describe("pageAssets：页面引用了哪些要内联的地址", () => {
  it("脚本的 src 和样式表的 href，按出现顺序、去重；data: / blob: 和空地址不要", () => {
    expect(
      pageAssets(`${PAGE}<script src="${CDN}"></script>
<script src="data:text/javascript,1"></script><script src=""></script>
<link rel="icon" href="/favicon.ico"><link rel="preload" href="/x.js">
<link href='/page-kit/extra.css' rel='StyleSheet'>`),
    ).toEqual([ECHARTS, FONT_CSS, CDN, "/page-kit/extra.css"]);
  });
});

describe("fetchAssets：由导出人的浏览器取库", () => {
  const ok = (text: string) => ({ ok: true, text: async () => text }) as Response;
  const origin = "https://shuzi.example";

  it("平台托管的和名单里的主机去取（不带 cookie），失败 / 非 2xx 记 null", async () => {
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith("echarts.min.js")) return ok("E");
      if (url.includes("jsdelivr")) throw new TypeError("Failed to fetch");
      return { ok: false, text: async () => "nope" } as Response;
    });
    const got = await fetchAssets(
      [ECHARTS, CDN, FONT_CSS],
      origin,
      ["cdn.jsdelivr.net", "fonts.googleapis.com"],
      fetcher,
    );
    expect(got).toEqual([
      { address: ECHARTS, text: "E" },
      { address: CDN, text: null },
      { address: FONT_CSS, text: null },
    ]);
    expect(fetcher.mock.calls[0]![0]).toBe(`${origin}${ECHARTS}`);
    expect(fetcher.mock.calls[0]![1]).toMatchObject({ credentials: "omit" });
  });

  it("名单外的主机和不是 http(s) 的地址不去取（和页面 CSP 同一条边界），直接记 null", async () => {
    const fetcher = vi.fn(async () => ok("x"));
    const got = await fetchAssets(
      ["https://evil.example/x.js", "ftp://cdn.jsdelivr.net/x.js", "//cdn.jsdelivr.net/y.js"],
      origin,
      ["cdn.jsdelivr.net"],
      fetcher,
    );
    expect(got.map((g) => g.text)).toEqual([null, null, "x"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("fetchPlatformText：平台自己的静态文件", () => {
  it("取到返回文字；取不到（非 2xx / 断网）抛出，导出整个失败", async () => {
    const good = async () => ({ ok: true, text: async () => "css" }) as Response;
    await expect(fetchPlatformText("/page-kit/styles/light.css", good)).resolves.toBe("css");
    const bad = async () => ({ ok: false, text: async () => "" }) as Response;
    await expect(fetchPlatformText("/page-kit/styles/x.css", bad)).rejects.toThrow("x.css");
    const down = async () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(fetchPlatformText("/page-kit/styles/x.js", down)).rejects.toThrow();
  });
});

describe("组件页面的离线导出", () => {
  const COMPONENTS = [
    { id: "kpi", version: 1, libs: [] },
    { id: "trend", version: 1, libs: ["echarts"] },
  ];
  const LIBS = [{ name: "echarts", version: "5.6.0", file: ECHARTS }];
  const WITH = `<html data-style="light"><body><section data-sz="trend@1" data-card="t"></section></body></html>`;

  it("没有 data-sz 的页面原样不动", () => {
    expect(withComponents(PAGE, { libs: LIBS, components: COMPONENTS })).toBe(PAGE);
  });

  it("在线时由宿主注入的库和运行脚本，导出时写成页面里的标签（相对地址），再由导出照常内联", () => {
    const page = withComponents(WITH, { libs: LIBS, components: COMPONENTS });
    expect(pageAssets(page)).toEqual([
      "/page-kit/components/core.css",
      ECHARTS,
      "/page-kit/components/core.js",
      "/page-kit/components/trend@1.js",
    ]);
    const { html, missing } = buildOfflinePage(
      input({
        html: page,
        libs: [
          { address: "/page-kit/components/core.css", text: ".tabulator{color:red}" },
          { address: ECHARTS, text: "window.echarts={}" },
          { address: "/page-kit/components/core.js", text: "window.CORE=1" },
          { address: "/page-kit/components/trend@1.js", text: "window.TREND=1" },
        ],
      }),
    );
    expect(missing).toEqual([]);
    expect(html).not.toMatch(/<script[^>]*\bsrc=/);
    expect(html).not.toMatch(/<link\b/);
    expect(html).toContain(".tabulator{color:red}");

    const order = [
      html.indexOf("data-shuzi-sdk"),
      html.indexOf("window.echarts={}"),
      html.indexOf("window.CORE=1"),
      html.indexOf("window.TREND=1"),
      html.indexOf('data-sz="trend@1"'),
    ];
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("inlineFonts：风格用到的托管字体写进离线文件", () => {
  const css =
    '@font-face{font-family:"Mono";src:url("/page-kit/fonts/jetbrains-mono-400.woff2") format("woff2")}' +
    '@font-face{font-family:"Serif";src:url("/page-kit/fonts/noto-serif-sc-400.woff2") format("woff2")}' +
    '@font-face{font-family:"Serif";src:url("/page-kit/fonts/noto-serif-sc-700.woff2") format("woff2")}' +
    ".sz-title{font-family:var(--sz-font-heading)}";
  const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
  const files: Record<string, string> = {
    "/page-kit/fonts/jetbrains-mono-400.woff2": "wOF2",
    "/page-kit/fonts/noto-serif-sc-400.woff2": "wOF2",
    "/page-kit/fonts/noto-serif-sc-700.woff2": "wOF2",
    "/page-kit/fonts/OFL-jetbrains-mono.txt": "Mono license */ text",
    "/page-kit/fonts/OFL-noto-serif-sc.txt": "Serif license",
    "/page-kit/fonts/OFL-unused.txt": "Unused license",
  };
  const serve = (missing: string[] = []) =>
    vi.fn(async (url: string) => ({
      ok: url in files && !missing.includes(url),
      arrayBuffer: async () => bytes(files[url] ?? ""),
    }));

  it("每个 /page-kit/fonts/ 的地址换成 data:（base64），别的不动", async () => {
    const fetcher = serve();
    const out = await inlineFonts(css, fetcher);
    expect(fetcher).toHaveBeenCalledWith("/page-kit/fonts/jetbrains-mono-400.woff2", {
      credentials: "omit",
    });
    expect(out).toContain('url("data:font/woff2;base64,d09GMg==") format("woff2")');
    expect(out).toContain(".sz-title{font-family:var(--sz-font-heading)}");
    expect(out).not.toContain("/page-kit/fonts/");
  });

  it("样式最前面的注释里带上用到的字体的 OFL 全文，只带用到的、同一款只带一次", async () => {
    const fetcher = serve();
    const out = await inlineFonts(css, fetcher);
    expect(out.startsWith("/*\n")).toBe(true);
    const comment = out.slice(0, out.indexOf("*/") + 2);
    expect(comment).toContain("SIL Open Font License 1.1");
    expect(comment).toContain("OFL-jetbrains-mono.txt");
    expect(comment).toContain("Mono license * / text");
    expect(comment.split("Serif license").length).toBe(2);
    expect(comment).not.toContain("Unused license");
    expect(fetcher.mock.calls.filter(([u]) => u.endsWith("OFL-noto-serif-sc.txt"))).toHaveLength(1);
    expect(out.slice(comment.length)).toContain("@font-face");
  });

  it("许可取不到的字体不嵌、也不在注释里", async () => {
    const out = await inlineFonts(css, serve(["/page-kit/fonts/OFL-jetbrains-mono.txt"]));
    expect(out).not.toContain('"Mono"');
    expect(out).not.toContain("OFL-jetbrains-mono.txt");
    expect(out).toContain("Serif license");
    expect(out).not.toContain("/page-kit/fonts/");
  });

  it("取不到的字体去掉这一条 src（离线文件里不留平台地址），退回系统字体", async () => {
    const out = await inlineFonts(css, async () => ({
      ok: false,
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    expect(out).not.toContain("/page-kit/fonts/");
    expect(out).not.toContain("@font-face");
    expect(out).not.toContain("Open Font License");
  });

  it("没有字体的风格原样返回、不发请求", async () => {
    const fetcher = vi.fn();
    expect(await inlineFonts(".a{color:red}", fetcher)).toBe(".a{color:red}");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
