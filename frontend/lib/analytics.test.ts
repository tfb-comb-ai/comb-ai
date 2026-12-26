// @vitest-environment jsdom
// @vitest-environment-options {"runScripts":"dangerously"}
import { beforeEach, describe, expect, it } from "vitest";

import { installAnalytics, isExcluded, pagePath } from "./analytics";

type W = Window & Record<string, unknown>;
const w = window as unknown as W;
const srcs = () =>
  Array.from(document.head.querySelectorAll("script[data-shuzi-analytics]")).map(
    (s) => (s as HTMLScriptElement).getAttribute("src") ?? "(inline)",
  );

beforeEach(() => {
  document.head.innerHTML = "";
  for (const k of ["_czc", "_hmt", "dataLayer", "gtag", "umami", "plausible", "__custom"])
    delete w[k];
});

describe("pagePath / isExcluded", () => {
  it("去掉查询参数和 hash", () => {
    expect(pagePath("/models/edit?id=abc&space=s1#x")).toBe("/models/edit");
    expect(pagePath("/a#b?c")).toBe("/a");
    expect(pagePath("")).toBe("/");
  });
  it("按路径前缀排除，不误伤同前缀的别的路由", () => {
    const ex = ["/embed", "/ai/share", "/login/"];
    expect(isExcluded("/ai/share", ex)).toBe(true);
    expect(isExcluded("/ai/share/x", ex)).toBe(true);
    expect(isExcluded("/login", ex)).toBe(true);
    expect(isExcluded("/ai/shared", ex)).toBe(false);
    expect(isExcluded("/ai", ex)).toBe(false);
  });
});

describe("installAnalytics", () => {
  it("没启用任何工具时什么都不插", () => {
    installAnalytics({ exclude_paths: [] }).track("/x");
    expect(srcs()).toEqual([]);
  });

  it("友盟：关自动统计、异步脚本、路由变化手动上报", () => {
    const t = installAnalytics({ cnzz: { enabled: true, site_id: "1281518142" } });
    expect(srcs()).toEqual(["https://s4.cnzz.com/z.js?id=1281518142&async=1"]);
    t.track("/reports");
    expect(w._czc).toEqual([
      ["_setAutoPageview", false],
      ["_trackPageview", "/reports"],
    ]);
  });

  it("百度：hm.js 带站点编号、手动上报路径", () => {
    const id = "0123456789abcdef0123456789abcdef";
    installAnalytics({ baidu: { enabled: true, site_id: id } }).track("/a");
    expect(srcs()).toEqual([`https://hm.baidu.com/hm.js?${id}`]);
    expect(w._hmt).toEqual([
      ["_setAutoPageview", false],
      ["_trackPageview", "/a"],
    ]);
  });

  it("GA4：send_page_view false，路由变化发 page_view", () => {
    installAnalytics({ ga4: { enabled: true, measurement_id: "G-ABC123" } }).track("/m");
    expect(srcs()).toEqual(["https://www.googletagmanager.com/gtag/js?id=G-ABC123"]);
    const calls = (w.dataLayer as IArguments[]).map((a) => Array.from(a));
    expect(calls[1]).toEqual(["config", "G-ABC123", { send_page_view: false }]);
    expect(calls[2]).toEqual([
      "event",
      "page_view",
      { page_path: "/m", page_location: `${location.origin}/m` },
    ]);
  });

  it("Umami：关自动上报，脚本到之前的那次加载完补报", () => {
    const sent: unknown[] = [];
    const t = installAnalytics({
      umami: { enabled: true, website_id: "id-1", script_url: "https://u.example.com/script.js" },
    });
    const el = document.head.querySelector("script")!;
    expect(el.getAttribute("data-auto-track")).toBe("false");
    expect(el.getAttribute("data-website-id")).toBe("id-1");
    t.track("/first");
    w.umami = { track: (fn: (p: object) => object) => sent.push(fn({ title: "t" })) };
    el.dispatchEvent(new Event("load"));
    t.track("/second");
    expect(sent).toEqual([
      { title: "t", url: "/first" },
      { title: "t", url: "/second" },
    ]);
  });

  it("Plausible：排队调用 pageview，地址不带查询参数", () => {
    installAnalytics({
      plausible: {
        enabled: true,
        domain: "bi.example.com",
        script_url: "https://p.example.com/js/script.manual.js",
      },
    }).track("/x");
    const q = (w.plausible as { q: IArguments[] }).q.map((a) => Array.from(a));
    expect(q).toEqual([["pageview", { u: `${location.origin}/x` }]]);
    expect(document.head.querySelector("script")!.getAttribute("data-domain")).toBe(
      "bi.example.com",
    );
  });

  it("自定义代码：inline 和 src 的 script 都重新创建，inline 会执行", () => {
    installAnalytics({
      custom: {
        enabled: true,
        head: '<script>document.title = String(41 + 1)</script><script async src="https://c.example.com/a.js"></script><meta name="k" content="v">',
      },
    });
    expect(document.title).toBe("42");
    expect(srcs()).toEqual(["(inline)", "https://c.example.com/a.js"]);
    expect(document.head.querySelector('meta[name="k"]')).not.toBeNull();
  });

  it("某个工具出错不影响其他工具", () => {
    Object.defineProperty(w, "_czc", {
      get: () => {
        throw new Error("boom");
      },
      configurable: true,
    });
    const t = installAnalytics({
      cnzz: { enabled: true, site_id: "1" },
      baidu: { enabled: true, site_id: "0123456789abcdef0123456789abcdef" },
    });
    expect(() => t.track("/a")).not.toThrow();
    expect(w._hmt).toContainEqual(["_trackPageview", "/a"]);
    delete w._czc;
  });
});
