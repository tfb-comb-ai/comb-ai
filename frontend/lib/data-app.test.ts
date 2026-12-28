import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import {
  buildSrcdoc,
  createThrottle,
  DOWNLOAD_MAX_CHARS,
  isPickEndMessage,
  parseEditItem,
  MAX_PICKED,
  parseDownloadMessage,
  parsePickMessage,
  MAX_PICK_IMAGE_CHARS,
  pickGenOf,
  parseStatusMessage,
  parseQueryMessage,
  safeFileName,
  SANDBOX,
  createQueryHold,
  HELD_PER_QUERY,
} from "./data-app";
import { formatAmount, formatPercent } from "./format";

const ENV = {
  origin: "https://shuzi.example",
  sources: [],
  styles: ["light", "dark-board"],
  libs: [{ name: "echarts", version: "5.6.0", file: "/page-libs/echarts@5.6.0/echarts.min.js" }],
};

describe("Data App 沙箱", () => {
  it("iframe 沙箱只放行脚本和弹窗（打印导出 PDF 要它）：没有 same-origin（否则能读宿主 localStorage 里的令牌）、没有表单 / 导航 / 下载", () => {
    expect(SANDBOX.split(" ").sort()).toEqual(["allow-modals", "allow-scripts"]);
  });
  it("CSP 禁一切网络：connect / frame / form / base 都不给，图片只认 data:；脚本只多了平台自己的库", () => {
    const csp = buildSrcdoc("", ENV).match(/Content-Security-Policy" content="([^"]*)"/)![1];
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain("connect-src");
    expect(csp).toContain("img-src data: blob:");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain(
      `script-src 'unsafe-inline' ${ENV.origin}/page-libs/ ${ENV.origin}/page-kit/;`,
    );
  });
  it("srcdoc：CSP 与数据 SDK 在用户 HTML 之前，用户的 CSP 只会更严", () => {
    const doc = buildSrcdoc("<!doctype html><h1>你好</h1><script>shuzi.query({})</script>", ENV);
    expect(doc.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(doc.indexOf("window.shuzi")).toBeLessThan(doc.indexOf("<h1>"));
    expect(doc).toContain("<h1>你好</h1>");
  });
  it("只认合规的查询消息：非对象、类型不对、缺 id / request 一律忽略", () => {
    expect(parseQueryMessage({ type: "shuzi:query", id: "1", request: { model_id: "m" } })).toEqual(
      {
        id: "1",
        request: { model_id: "m" },
      },
    );
    for (const bad of [
      null,
      "x",
      1,
      {},
      { type: "shuzi:query" },
      { type: "shuzi:query", id: 1, request: {} },
      { type: "shuzi:query", id: "1", request: [] },
      { type: "other", id: "1", request: {} },
    ])
      expect(parseQueryMessage(bad)).toBeNull();
  });
  it("数据桥限流：一分钟内超过上限的查询被拒，窗口滑走后恢复（防页面里的脚本刷爆后端）", () => {
    let now = 0;
    const allow = createThrottle(3, 60_000, () => now);
    expect([allow(), allow(), allow(), allow()]).toEqual([true, true, true, false]);
    now = 61_000;
    expect(allow()).toBe(true);
  });
});

describe("Data App language bridge", () => {
  it("updates locale without replacing user HTML and ignores messages from other frames", () => {
    const listeners: ((event: { source: unknown; data: unknown }) => void)[] = [];
    const parent = { postMessage() {} };
    const window = {
      addEventListener(event: string, listener: (typeof listeners)[number]) {
        if (event !== "message") return;
        listeners.push(listener);
      },
      shuzi: undefined as unknown,
    };
    const document = { documentElement: { lang: "" } };
    const script = buildSrcdoc("<h1>用户内容</h1>", ENV).match(/<script>([\s\S]*?)<\/script>/)![1];
    runInNewContext(script, { window, parent, document });
    const shuzi = window.shuzi as {
      locale: string;
      onLocaleChange(listener: (locale: string) => void): () => void;
    };
    expect(window.shuzi).toBeDefined();
    const changes: string[] = [];
    const off = shuzi.onLocaleChange((locale) => changes.push(locale));
    listeners[0]({ source: {}, data: { type: "shuzi:locale", locale: "en" } });
    expect(shuzi.locale).toBe("zh-CN");
    listeners[0]({ source: parent, data: { type: "shuzi:locale", locale: "en" } });
    expect(shuzi.locale).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(changes).toEqual(["en"]);
    for (const locale of ["ja", "ko", "fr", "de", "es", "pt-BR"]) {
      listeners[0]({ source: parent, data: { type: "shuzi:locale", locale } });
      expect(shuzi.locale).toBe(locale);
      expect(document.documentElement.lang).toBe(locale);
    }
    listeners[0]({ source: parent, data: { type: "shuzi:locale", locale: "xx" } });
    expect(shuzi.locale).toBe("pt-BR");
    off();
    listeners[0]({ source: parent, data: { type: "shuzi:locale", locale: "zh-CN" } });
    expect(changes).toEqual(["en", "ja", "ko", "fr", "de", "es", "pt-BR"]);
  });
});

it("the Shuzi SDK uses only the Shuzi query bridge", async () => {
  const handlers = new Set<(event: { source: unknown; data: unknown }) => void>();
  const messages: { type: string; id?: string; request?: unknown }[] = [];
  const parent = {
    postMessage(message: (typeof messages)[number]) {
      messages.push(message);
    },
  };
  const window = {
    addEventListener(event: string, listener: (event: { source: unknown; data: unknown }) => void) {
      if (event === "message") handlers.add(listener);
    },
    removeEventListener(
      _event: string,
      listener: (event: { source: unknown; data: unknown }) => void,
    ) {
      handlers.delete(listener);
    },
    shuzi: undefined as unknown,
  };
  const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1];
  runInNewContext(script, { window, parent, document: { documentElement: { lang: "" } } });
  const sdk = window.shuzi as { query(request: unknown): Promise<unknown> };
  expect(sdk).toBeDefined();
  for (const api of [sdk]) {
    const request = { model_id: "m", measures: ["v.amount"] };
    const pending = api.query(request);
    const message = messages.at(-1)!;
    expect(parseQueryMessage(message)?.request).toEqual(request);
    for (const listener of handlers)
      listener({
        source: parent,
        data: { type: "shuzi:result", id: message.id, result: { rows: [] } },
      });
    await expect(pending).resolves.toEqual({ rows: [] });
    expect(handlers.size).toBe(1);
  }
});

describe("页面里的 shuzi.format：和宿主的格式化逐字一致", () => {


  const AMOUNTS = ["86197.010000", "123456789012345678.129", "-0.5", "0", "88.5", "-0.000", "1000"];
  const RATIOS = ["0.0560", "0.053571428571", "1.134657571068", "-0.25", "12", "-0.00001"];
  it("amount / percent 用的是同一套规则（截断不进位、千分位、负零）", () => {
    const window = { addEventListener() {}, shuzi: undefined as unknown };
    const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1];
    runInNewContext(script, { window, parent: { postMessage() {} }, document: {} });
    const format = (window.shuzi as { format: Record<string, (v: unknown, s?: number) => string> })
      .format;
    for (const value of AMOUNTS) {
      expect(format.amount(value)).toBe(formatAmount(value));
      expect(format.amount(value, 2)).toBe(formatAmount(value, { scale: 2 }));
    }
    for (const value of RATIOS) expect(format.percent(value)).toBe(formatPercent(value));
    expect(format.amount(null)).toBe("—");
    expect(format.percent(undefined)).toBe("—");
  });
});

describe("Data App 下载桥", () => {
  it("SDK 里有 shuzi.download，走 postMessage 给宿主", () => {
    expect(buildSrcdoc("<p>x</p>", ENV)).toContain('type:"shuzi:download"');
  });
  it("只放行 CSV / JSON / 纯文本；内容要是字符串、不能过大；缺 id 或 file 一律忽略", () => {
    const ok = parseDownloadMessage({
      type: "shuzi:download",
      id: "7",
      file: { name: "综合矩阵.csv", type: "text/csv", content: "a,b\n1,2" },
    });
    expect(ok).toEqual({ id: "7", name: "综合矩阵.csv", type: "text/csv", content: "a,b\n1,2" });
    for (const bad of [
      null,
      { type: "shuzi:download", id: "1" },
      {
        type: "shuzi:download",
        id: "1",
        file: { name: "x", type: "text/html", content: "<script>" },
      },
      {
        type: "shuzi:download",
        id: "1",
        file: { name: "x", type: "application/javascript", content: "" },
      },
      { type: "shuzi:download", id: "1", file: { name: "x", type: "text/csv", content: 1 } },
      { type: "shuzi:download", id: 1, file: { name: "x", type: "text/csv", content: "" } },
      {
        type: "shuzi:download",
        id: "1",
        file: { name: "x", type: "text/csv", content: "x".repeat(DOWNLOAD_MAX_CHARS + 1) },
      },
    ])
      expect(parseDownloadMessage(bad)).toBeNull();
  });
  it("PNG 要核对文件头：真的 PNG 解成字节存，换个类型名的别的东西不存", () => {
    const png = "data:image/png;base64," + btoa("\x89PNG\r\n\x1a\n" + "IHDR");
    const ok = parseDownloadMessage({
      type: "shuzi:download",
      id: "9",
      file: { name: "报告", type: "image/png", content: png },
    });
    expect(ok?.name).toBe("报告.png");
    expect(ok?.content).toBeInstanceOf(Uint8Array);
    expect(Array.from((ok?.content as Uint8Array).slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    for (const content of [
      "data:image/png;base64," + btoa("<svg onload=alert(1)>"),
      "data:text/html;base64," + btoa("\x89PNG\r\n\x1a\n"),
      "\x89PNG",
      "data:image/png;base64,***",
    ])
      expect(
        parseDownloadMessage({
          type: "shuzi:download",
          id: "9",
          file: { name: "x", type: "image/png", content },
        }),
      ).toBeNull();
  });
  it("SDK 里有 shuzi.email，走 postMessage 给宿主", () => {
    expect(buildSrcdoc("", ENV)).toContain('type:"shuzi:email"');
  });
  it("宿主告知能不能导出：shuzi.canExport 跟着变、通知订阅者；别的窗口发来的不认", () => {
    const handlers: ((event: { source: unknown; data: unknown }) => void)[] = [];
    const parent = { postMessage() {} };
    const window = {
      addEventListener: (type: string, fn: (typeof handlers)[number]) =>
        type === "message" && handlers.push(fn),
      removeEventListener() {},
      shuzi: undefined as unknown,
    };
    const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1];
    runInNewContext(script, { window, parent, document: { documentElement: { lang: "" } } });
    const sdk = window.shuzi as {
      canExport: boolean;
      onPermissionsChange(fn: (p: { export: boolean }) => void): () => void;
    };
    expect(sdk.canExport).toBe(true);
    const seen: boolean[] = [];
    sdk.onPermissionsChange((p) => seen.push(p.export));
    const send = (source: unknown, data: unknown) => handlers.forEach((h) => h({ source, data }));
    send({}, { type: "shuzi:permissions", export: false });
    expect(sdk.canExport).toBe(true);
    send(parent, { type: "shuzi:permissions", export: false });
    expect(sdk.canExport).toBe(false);
    expect(seen).toEqual([false]);
  });
  it("文件名去掉路径和怪字符，扩展名强制跟格式走", () => {
    expect(safeFileName("资产平台2026年10月业绩报告", "message/rfc822")).toBe(
      "资产平台2026年10月业绩报告.eml",
    );
    expect(safeFileName("../../etc/passwd", "text/plain")).toBe("passwd.txt");
    expect(safeFileName("回测<净值>.exe", "text/csv")).toBe("回测净值.exe.csv");
    expect(safeFileName("交易热度（单口径）.JSON", "application/json")).toBe(
      "交易热度（单口径）.json",
    );
    expect(safeFileName("", "text/csv")).toBe("data.csv");
  });
});

describe("页面套件：风格注入、图卡编号、库的版本", () => {
  it("按 data-style 注入风格，排在页面正文之前、CSP 之后", () => {
    const doc = buildSrcdoc('<html data-style="dark-board"><body>x</body></html>', ENV);
    const at = (text: string) => doc.indexOf(text);
    expect(at("Content-Security-Policy")).toBeGreaterThanOrEqual(0);
    expect(at("Content-Security-Policy")).toBeLessThan(at("/page-kit/styles/dark-board.css"));
    expect(at("/page-kit/styles/dark-board.js")).toBeLessThan(at("window.shuzi="));
    expect(at("window.shuzi=")).toBeLessThan(at("<body>x</body>"));
  });
  it("没声明风格、风格不认识：用第一套，页面照常显示", () => {
    expect(buildSrcdoc("<p>x</p>", ENV)).toContain("/page-kit/styles/light.css");
    expect(buildSrcdoc('<html data-style="gone">', ENV)).toContain("/page-kit/styles/light.css");
  });
  it("页面里写的是旧版本的库地址：换成现在这一版（升级后旧目录已经不在了）", () => {
    const doc = buildSrcdoc('<script src="/page-libs/echarts@5.4.0/echarts.min.js"></script>', ENV);
    expect(doc).toContain('src="/page-libs/echarts@5.6.0/echarts.min.js"');
    expect(doc).not.toContain("5.4.0");

    expect(buildSrcdoc('<script src="/page-libs/x@1/x.js"></script>', ENV)).toContain(
      "/page-libs/x@1/x.js",
    );
  });
  it("取数消息带图卡编号；不是字符串或太长的丢掉", () => {
    const base = { type: "shuzi:query", id: "1", request: { model_id: "m", query: {} } };
    expect(parseQueryMessage({ ...base, card: "trend" })?.card).toBe("trend");
    expect(parseQueryMessage({ ...base, card: 3 })?.card).toBeUndefined();
    expect(parseQueryMessage({ ...base, card: "x".repeat(65) })?.card).toBeUndefined();
  });
  it("shuzi.query 的第二个参数把图卡编号带给宿主；shuzi.chart 用当前风格的主题", () => {
    const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1];
    const posted: Record<string, unknown>[] = [];
    const registered: string[] = [];
    const inits: unknown[][] = [];
    const win: Record<string, unknown> = {
      addEventListener: () => {},
      removeEventListener: () => {},
      __shuziTheme: { color: ["#111111"] },
      echarts: {
        registerTheme: (name: string) => registered.push(name),
        init: (...args: unknown[]) => (inits.push(args), { resize: () => {} }),
      },
    };
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
    new Function("window", "parent", "document", script)(win, parent, { documentElement: {} });
    const shuzi = win.shuzi as {
      query: (request: object, options?: object) => Promise<unknown>;
      chart: (el: object) => unknown;
    };
    void shuzi.query({ model_id: "m" }, { card: "trend" });
    void shuzi.query({ model_id: "m" });
    const queries = posted.filter((m) => m.type === "shuzi:query");
    expect(queries[0].card).toBe("trend");
    expect("card" in queries[1]).toBe(false);
    const el = {};
    shuzi.chart(el);
    shuzi.chart(el);
    expect(registered).toEqual(["shuzi"]);
    expect(inits[0].slice(0, 2)).toEqual([el, "shuzi"]);
    delete win.echarts;
    expect(() => shuzi.chart(el)).toThrow(/echarts/);
  });
});

describe("shuzi.query：没替换的 $param 占位不发出去", () => {
  it("手写脚本带 {$param} 直接拒绝并说清原因，不打扰宿主（真实对话里接口判“请求参数不合法”）", async () => {
    const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1];
    const posted: Record<string, unknown>[] = [];
    const win: Record<string, unknown> = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
    new Function("window", "parent", "document", script)(win, parent, { documentElement: {} });
    const shuzi = win.shuzi as { query: (request: object) => Promise<unknown> };
    const request = {
      model_id: "m",
      query: { filters: [{ member: "v.m", operator: "equals", values: { $param: "month" } }] },
    };
    await expect(shuzi.query(request)).rejects.toThrow(/\$param.*sz-queries/);

    await expect(shuzi.query(request)).rejects.toThrow(/values 或时间维度的 dateRange/);
    expect(posted.filter((m) => m.type === "shuzi:query")).toEqual([]);
  });
});

describe("页面拾取：宿主这边收到的消息", () => {
  const item = {
    card: "trend",
    title: "趋势",
    path: '[data-card="trend"]',
    tag: "section",
    text: "每日互动效率",
    rect: { x: 10, y: 20, width: 300, height: 200 },
  };
  it("合法的原样返回", () => {
    expect(parsePickMessage({ type: "shuzi:picked", items: [item] })).toEqual([item]);

    const plain = { path: "body > p:nth-of-type(1)", tag: "p", text: "", rect: item.rect };
    expect(parsePickMessage({ type: "shuzi:picked", items: [plain] })).toEqual([plain]);
  });
  it("形状不对一律忽略：不是消息、items 不是数组或空、元素缺字段、rect 不是有限数字", () => {
    for (const bad of [
      null,
      "x",
      {},
      { type: "other", items: [item] },
      { type: "shuzi:picked" },
      { type: "shuzi:picked", items: "x" },
      { type: "shuzi:picked", items: [] },
      { type: "shuzi:picked", items: [null] },
      { type: "shuzi:picked", items: [{ ...item, path: 1 }] },
      { type: "shuzi:picked", items: [{ ...item, tag: undefined }] },
      { type: "shuzi:picked", items: [{ ...item, rect: { x: 1, y: 2, width: 3 } }] },
      { type: "shuzi:picked", items: [{ ...item, rect: { ...item.rect, width: Infinity } }] },
      { type: "shuzi:picked", items: [{ ...item, rect: { ...item.rect, y: "2" } }] },
      { type: "shuzi:picked", items: [{ ...item, rect: undefined }] },

      { type: "shuzi:picked", items: [item, { ...item, rect: {} }] },
    ])
      expect(parsePickMessage(bad)).toBeNull();
  });
  it("最多 8 个，多的丢掉；字符串按上限截断", () => {
    const nine = Array.from({ length: MAX_PICKED + 1 }, (_, i) => ({ ...item, path: `#n${i}` }));
    const got = parsePickMessage({ type: "shuzi:picked", items: nine })!;
    expect(got.map((x) => x.path)).toEqual(nine.slice(0, MAX_PICKED).map((x) => x.path));
    const long = parsePickMessage({
      type: "shuzi:picked",
      items: [
        {
          ...item,
          card: "c".repeat(100),
          title: "标".repeat(300),
          path: "p".repeat(400),
          tag: "t".repeat(40),
          text: "字".repeat(300),
        },
      ],
    })![0]!;
    expect([long.card, long.title, long.path, long.tag, long.text].map((v) => v!.length)).toEqual([
      64, 200, 300, 20, 200,
    ]);
  });
  it("新字段（代码阅读设计 §6.3）：形状不对的那一项丢掉、元素照收；截图只认 ≤ 2 MB 的 PNG；样式只认清单里的", () => {
    const rich = {
      ...item,
      selector: 'body > [data-card="trend"]',
      src: "n12",
      component: "trend@1",
      role: "region",
      name: "趋势图",
      styles: { "font-size": "14px", onclick: "x", color: 1 },
      image: "data:image/png;base64,iVBORw0KGgo=",
    };
    expect(parsePickMessage({ type: "shuzi:picked", items: [rich] })![0]).toEqual({
      ...rich,
      styles: { "font-size": "14px" },
    });
    const bad = {
      ...item,
      src: "n12; x",
      component: "<b>",
      styles: "font-size: 9px",
      image: "data:image/svg+xml;base64,PHN2Zz4=",
    };
    expect(parsePickMessage({ type: "shuzi:picked", items: [bad] })).toEqual([item]);
    const huge = `data:image/png;base64,${"A".repeat(MAX_PICK_IMAGE_CHARS)}`;
    expect(parsePickMessage({ type: "shuzi:picked", items: [{ ...item, image: huge }] })).toEqual([
      item,
    ]);
    const long = parsePickMessage({
      type: "shuzi:picked",
      items: [{ ...item, selector: "s".repeat(900), name: "n".repeat(300) }],
    })![0]!;
    expect([long.selector!.length, long.name!.length]).toEqual([700, 200]);
  });
  it("拾取代号：宿主丢掉对不上的；老页面不带就是 0", () => {
    expect(pickGenOf({ type: "shuzi:picked", gen: 3 })).toBe(3);
    expect(pickGenOf({ type: "shuzi:picked" })).toBe(0);
    expect(pickGenOf({ type: "shuzi:picked", gen: "3" })).toBe(0);
    expect(pickGenOf(null)).toBe(0);
  });
  it("页面里按 Esc 发来的结束消息", () => {
    expect(isPickEndMessage({ type: "shuzi:pick-end" })).toBe(true);
    for (const bad of [null, "x", {}, { type: "shuzi:picked" }])
      expect(isPickEndMessage(bad)).toBe(false);
  });
});



describe("组件：宿主按页面里的 data-sz 注入运行脚本和库", () => {
  const COMPONENTS = [
    { id: "kpi", version: 1, libs: [] },
    { id: "trend", version: 1, libs: ["echarts"] },
  ];
  const env = { ...ENV, components: COMPONENTS };
  const lib = ENV.libs.find((l) => l.name === "echarts")!;

  it("没有 data-sz 的页面：拼出来的和不带组件清单时逐字相同（老页面不多加载任何东西）", () => {
    const html = `<html data-style="light"><section data-card="a">x</section></html>`;
    expect(buildSrcdoc(html, env)).toBe(buildSrcdoc(html, ENV));
    expect(buildSrcdoc(html, env)).not.toContain("components/core.js");
  });

  it("用到的组件：库 → 公共运行层 → 各自的运行脚本，都在页面正文之前；没用到的不加载", () => {
    const html = `<main><section data-sz="trend@1" data-card="t"></section></main>`;
    const doc = buildSrcdoc(html, env);
    const at = (text: string) => doc.indexOf(text);
    const order = [
      at(`<link rel="stylesheet" href="${ENV.origin}/page-kit/components/core.css">`),
      at(`<script src="${ENV.origin}${lib.file}">`),
      at(`<script src="${ENV.origin}/page-kit/components/core.js">`),
      at(`<script src="${ENV.origin}/page-kit/components/trend@1.js">`),
      at("<main>"),
    ];
    expect(order.every((n) => n > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(doc).not.toContain("components/kpi@1.js");
  });

  it("页面自己已经写了这个库的标签：不重复加载", () => {
    const html = `<script src="${lib.file}"></script><section data-sz="trend@1"></section>`;
    const doc = buildSrcdoc(html, env);
    expect(doc.split(lib.file).length - 1).toBe(1);
  });

  it("写了平台没有的组件：运行层照样加载（由它在那张图卡上写明原因）", () => {
    const doc = buildSrcdoc(`<section data-sz="gauge@1"></section>`, env);
    expect(doc).toContain("/page-kit/components/core.js");
    expect(doc).not.toContain("gauge@1.js");
  });

  it("取数消息的 cards：一次取数报给几张图卡（它们绑同一个查询）；不是字符串、太长、太多的丢掉", () => {
    const base = { type: "shuzi:query", id: "1", request: { model_id: "m" } };
    expect(parseQueryMessage({ ...base, cards: ["a", "b"] })?.cards).toEqual(["a", "b"]);
    expect(parseQueryMessage({ ...base, cards: ["a", 3, "x".repeat(65)] })?.cards).toEqual(["a"]);
    expect(
      parseQueryMessage({ ...base, cards: Array.from({ length: 12 }, (_, i) => `c${i}`) })?.cards,
    ).toHaveLength(8);
    expect(parseQueryMessage({ ...base, cards: "a" })?.cards).toBeUndefined();
    expect(parseQueryMessage(base)?.cards).toBeUndefined();
  });

  it("SDK：shuzi.query 的 cards 选项原样带进消息", () => {
    const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1];
    expect(script).toContain("options.cards");
  });
});

describe("parseStatusMessage：页面报的运行情况（页面里的脚本说的话，一律严格校验）", () => {
  const card = {
    card: "a",
    component: "trend@1",
    title: "趋势",
    state: "ready",
    message: "",
    query: "q",
  };
  const query = { name: "q", state: "ok", rows: 12, ms: 340, error: "" };
  it("形状对的原样收下", () => {
    expect(parseStatusMessage({ type: "shuzi:status", cards: [card], queries: [query] })).toEqual({
      cards: [card],
      queries: [query],
    });
  });
  it("别的消息、形状不对的不认", () => {
    expect(parseStatusMessage({ type: "shuzi:picked", cards: [card], queries: [] })).toBeNull();
    expect(parseStatusMessage({ type: "shuzi:status", cards: "x", queries: [] })).toBeNull();
    expect(parseStatusMessage(null)).toBeNull();
  });
  it("不认识的状态、不是字符串的字段：那一项丢掉，别的照收", () => {
    const got = parseStatusMessage({
      type: "shuzi:status",
      cards: [card, { ...card, state: "exploded" }, { ...card, card: 3 }],
      queries: [query, { ...query, state: "weird" }],
    })!;
    expect(got.cards).toEqual([card]);
    expect(got.queries).toEqual([query]);
  });
  it("字符串截断、数量封顶、行数和耗时不是有限数就当没有", () => {
    const long = "错".repeat(2000);
    const got = parseStatusMessage({
      type: "shuzi:status",
      cards: Array.from({ length: 300 }, (_, i) => ({
        ...card,
        card: `c${i}`,
        state: "error",
        message: long,
      })),
      queries: [{ ...query, rows: "12", ms: Infinity, error: long }],
    })!;
    expect(got.cards).toHaveLength(100);
    expect(got.cards[0]!.message).toHaveLength(400);
    expect(got.queries[0]).toMatchObject({ rows: null, ms: null });
    expect(got.queries[0]!.error).toHaveLength(400);
  });
});

describe("编辑模式：只在自己的页面、看着最新一版时拼进去", () => {
  const EDIT_ENV = {
    ...ENV,
    libs: [
      ...ENV.libs,
      { name: "penpal", version: "8.0.1", file: "/page-libs/penpal@8.0.1/penpal.min.js" },
    ],
  };
  const PAGE = '<html><body><main><section data-card="a">文字</section></main></body></html>';
  it("开着编辑：正文的标签带源码位置编号、加载 penpal、SDK 里有编辑的那段；没开就和以前逐字相同", () => {
    const plain = buildSrcdoc(PAGE, EDIT_ENV);

    expect(plain).not.toMatch(/data-sz-src="n\d/);
    expect(plain).not.toContain("penpal");
    const editing = buildSrcdoc(PAGE, { ...EDIT_ENV, edit: true });
    expect(editing).toContain('<main data-sz-src="n1"><section data-card="a" data-sz-src="n2">');
    expect(editing).toContain(
      '<script src="https://shuzi.example/page-libs/penpal@8.0.1/penpal.min.js"></script>',
    );

    expect(editing).toContain('allowedOrigins:["https://shuzi.example"]');

    expect(buildSrcdoc(PAGE, { ...ENV, edit: true })).not.toMatch(/data-sz-src="n\d/);
  });
  it("看自己的产物（mark）：正文的标签带编号、编号和编辑模式同一份，但不加载 penpal 和编辑那段（代码阅读设计 §6.2）", () => {
    const marked = buildSrcdoc(PAGE, { ...EDIT_ENV, mark: true });
    expect(marked).toContain('<main data-sz-src="n1"><section data-card="a" data-sz-src="n2">');
    expect(marked).not.toContain("penpal");
    expect(marked).not.toContain("edApply");

    expect(buildSrcdoc(PAGE, { ...EDIT_ENV, mark: false })).toBe(buildSrcdoc(PAGE, EDIT_ENV));
  });
  it("编辑的那段也是 ES5、不出现模板字符串", () => {
    const script = buildSrcdoc(PAGE, { ...EDIT_ENV, edit: true }).match(
      /<script>([\s\S]*?)<\/script>/,
    )![1]!;
    expect(script).toContain("edApply");
    expect(script).not.toMatch(/`|=>|\blet\b|\bconst\b/);
  });
  it("框里报来的选中元素：严格校验，编号形状不对整条丢", () => {
    const item = {
      src: "n2",
      path: '[data-card="a"]',
      tag: "section",
      text: "文字",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      card: "a",
      component: "trend@1",
      query: "q",
      textable: true,
    };
    expect(parseEditItem(item)).toMatchObject({ src: "n2", component: "trend@1", textable: true });
    expect(parseEditItem({ ...item, src: "x2" })).toBeNull();
    expect(parseEditItem({ ...item, rect: { x: "1" } })).toBeNull();
    expect(parseEditItem({ ...item, component: "<b>" })?.component).toBeUndefined();
  });

  it("编辑面板要的计算后样式：只认清单里的名字、字符串，每项截到 120", () => {
    const item = {
      src: "n2",
      path: "h1",
      tag: "h1",
      text: "标题",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      textable: true,
      computed: {
        "font-size": "48px",
        color: "rgb(1, 2, 3)",
        "font-weight": 700,
        cursor: "pointer",
        display: "x".repeat(200),
      },
    };
    expect(parseEditItem(item)?.computed).toEqual({
      "font-size": "48px",
      color: "rgb(1, 2, 3)",
      display: "x".repeat(120),
    });
    expect(parseEditItem({ ...item, computed: "bad" })?.computed).toBeUndefined();
  });
});

describe("编辑面板重做（设计 §8）：任意元素、继承、截图", () => {
  it("没有源码编号的元素用框里的临时编号 r<n>：照样收下但一律当不能改、不能就地改文字", async () => {
    const { parseEditItem } = await import("./data-app");
    const base = { path: "div", tag: "div", text: "", rect: { x: 0, y: 0, width: 1, height: 1 } };
    expect(parseEditItem({ ...base, ref: "r3", textable: true })).toMatchObject({
      src: "r3",
      locked: "script",
      textable: false,
    });
    expect(parseEditItem({ ...base, ref: "r3", locked: "shadow" })?.locked).toBe("shadow");

    expect(parseEditItem({ ...base, src: "n4", locked: "component" })?.locked).toBe("component");
    expect(parseEditItem({ ...base, src: "n4", locked: "whatever" })?.locked).toBeUndefined();
    expect(parseEditItem({ ...base, ref: "x9" })).toBeNull();
    expect(parseEditItem({ ...base })).toBeNull();

    expect(
      parseEditItem({ ...base, src: "n1", inherited: ["font-size", "padding", "color"] })
        ?.inherited,
    ).toEqual(["font-size", "color"]);
  });
  it("computed 的回答：新形状 {styles, inherited}，老框只回样式本身", async () => {
    const { parseComputedReport } = await import("./data-app");
    expect(
      parseComputedReport({ styles: { "font-size": "16px" }, inherited: ["font-size"] }),
    ).toEqual({ computed: { "font-size": "16px" }, inherited: ["font-size"] });
    expect(parseComputedReport({ "font-size": "16px" })).toEqual({
      computed: { "font-size": "16px" },
      inherited: [],
    });
    expect(parseComputedReport(null)).toBeNull();
  });
  it("截图只收 PNG 的 data URL、不超过 2 MB", async () => {
    const { parseShot, MAX_PICK_IMAGE_CHARS } = await import("./data-app");
    expect(parseShot("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(parseShot("data:image/svg+xml;base64,AAAA")).toBeNull();
    expect(parseShot(`data:image/png;base64,${"A".repeat(MAX_PICK_IMAGE_CHARS)}`)).toBeNull();
    expect(parseShot(42)).toBeNull();
  });
  it("截图库只在自己的页面（拾取编号 / 编辑）注入；分享、导出、线上不加", async () => {
    const { buildSrcdoc } = await import("./data-app");
    const libs = [
      {
        name: "html-to-image",
        version: "1.11.13",
        file: "/page-libs/html-to-image@1.11.13/html-to-image.js",
        kind: "script" as const,
        global: "htmlToImage",
        internal: true,
      },
    ];
    const env = { origin: "https://shuzi.example", sources: [], styles: ["light"], libs };
    expect(buildSrcdoc("<p>x</p>", { ...env, mark: true })).toContain("html-to-image.js");
    expect(buildSrcdoc("<p>x</p>", env)).not.toContain("html-to-image.js");
  });
});

describe("隐藏时的取数", () => {
  const ask = (id: string, view: string) => ({ id, request: { view } });
  it("没问过的照常取，重复的留到重新显示、同一条归一组", () => {
    const hold = createQueryHold<{ id: string; request: unknown }>(() => {});
    expect(hold.take(ask("1", "a"))).toBe(false);
    expect(hold.take(ask("2", "a"))).toBe(false);
    hold.hide();
    expect(hold.take(ask("3", "a"))).toBe(true);
    expect(hold.take(ask("4", "a"))).toBe(true);
    expect(hold.take(ask("5", "b"))).toBe(false);
    expect(hold.show().map((group) => group.map((m) => m.id))).toEqual([["3", "4"]]);
    expect(hold.show()).toEqual([]);
    expect(hold.take(ask("6", "a"))).toBe(false);
  });
  it("隐藏很久、同一条重复很多次：只留最近的几次，更早的交出去回掉", () => {
    const dropped: string[] = [];
    const hold = createQueryHold<{ id: string; request: unknown }>((m) => dropped.push(m.id));
    hold.take(ask("0", "a"));
    hold.hide();
    for (let i = 1; i <= HELD_PER_QUERY + 3; i++) expect(hold.take(ask(String(i), "a"))).toBe(true);
    expect(dropped).toEqual(["1", "2", "3"]);
    expect(hold.show()[0]).toHaveLength(HELD_PER_QUERY);
  });
  it("页面重新加载过：上一份问过的、留着的都不算", () => {
    const hold = createQueryHold<{ id: string; request: unknown }>(() => {});
    hold.take(ask("1", "a"));
    hold.hide();
    hold.take(ask("2", "a"));
    hold.reset();
    expect(hold.take(ask("3", "a"))).toBe(false);
    expect(hold.show()).toEqual([]);
  });
});
