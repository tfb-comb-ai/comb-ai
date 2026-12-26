// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { preloadsOf } from "./craft-warm";

describe("preloadsOf：照抄应用 index.html 里自己写的预加载", () => {
  it("脚本、wasm 都认，别的 link 不认", () => {
    const html = `<link rel="icon" href="./x.ico"/>
<link rel="modulepreload" href="./gridcraft-web-1.js" crossorigin="anonymous"><link rel="preload" href="./gridcraft-web-1_bg.wasm" crossorigin="anonymous" as="fetch" type="application/wasm">`;
    expect(preloadsOf(html)).toEqual([
      { href: "gridcraft-web-1.js", as: "script" },
      { href: "gridcraft-web-1_bg.wasm", as: "fetch" },
    ]);
  });
});

describe("warmCraft：按记住的档位预取", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const run = async (tier: string | null, formats: string[]) => {
    vi.resetModules();
    if (tier) localStorage.setItem("shuzi.office.tier.v1", tier);
    vi.useFakeTimers();
    const fetch = vi.fn(async () => new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const loaded: string[] = [];
    const { warmCraft } = await import("./craft-warm");
    warmCraft(formats, {
      sheet: async () => void loaded.push("sheet"),
      slides: async () => void loaded.push("slides"),
    });
    await vi.runAllTimersAsync();
    return { urls: fetch.mock.calls.map((c) => String((c as unknown[])[0])), loaded };
  };

  it("记住的是 Web 版（或没有记录）：不取 /craft/，只把 Web 版编辑器的代码块取一次", async () => {
    const out = await run(null, ["xlsx", "docx", "pptx", "xlsx"]);
    expect(out.urls.filter((u) => u.includes("/craft/"))).toEqual([]);
    expect(out.loaded.sort()).toEqual(["sheet", "slides"]);
  });

  it("记住的是标准版：照旧预取 Craft 应用，不加载 Web 版编辑器", async () => {
    const out = await run("standard", ["xlsx"]);
    expect(out.urls.some((u) => u.includes("/craft/gridcraft@"))).toBe(true);
    expect(out.loaded).toEqual([]);
  });

  it("Markdown 不预取任何东西", async () => {
    const out = await run(null, ["md"]);
    expect(out.urls).toEqual([]);
    expect(out.loaded).toEqual([]);
  });
});
