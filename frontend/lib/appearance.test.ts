import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import {
  appearanceScript,
  DEFAULT_SCHEME,
  parseFont,
  parseLayout,
  parseMode,
  parsePreset,
  parseRadius,
  parseScale,
  parseScheme,
  parseTheme,
  FONT_KEY,
  LAYOUT_KEY,
  MODE_KEY,
  PRESET_KEY,
  RADIUS_KEY,
  SCALE_KEY,
  SCHEME_KEY,
  THEME_KEY,
} from "./appearance";

describe("外观偏好", () => {
  it("首次访问与损坏值回退到各自默认值", () => {
    for (const value of [undefined, null, "", {}, "wrong"]) {
      expect(parseMode(value)).toBe("system");
      expect(parseTheme(value)).toBe("minimal");
      expect(parsePreset(value)).toBe("default");
      expect(parseRadius(value)).toBe("default");
      expect(parseScale(value)).toBe("default");
      expect(parseFont(value)).toBe("default");
      expect(parseLayout(value)).toBe("full");
      expect(parseScheme(value)).toBe("default");
    }
  });

  it("保留有效偏好", () => {
    expect(parseTheme("minimal")).toBe("minimal");
    expect(parseTheme("apple")).toBe("apple");
    expect(parseTheme("classic")).toBe("classic");
    expect(parseMode("light")).toBe("light");
    expect(parseMode("dark")).toBe("dark");
    expect(parsePreset("azure")).toBe("azure");
    expect(parseRadius("xl")).toBe("xl");
    expect(parseScale("sm")).toBe("sm");
    expect(parseFont("serif")).toBe("serif");
    expect(parseLayout("centered")).toBe("centered");
  });

  it("旧 hex 偏好映射为简约，保留原有风格选择", () => {
    expect(parseTheme("hex")).toBe("minimal");
  });

  it("首屏脚本在存储被禁止时仍然设置全部默认值（配色按缺省方案每周轮换）", () => {
    const root = { dataset: {} as Record<string, string> };
    runInNewContext(appearanceScript, {
      document: { documentElement: root },
      localStorage: {
        getItem() {
          throw new Error("blocked");
        },
      },
    });
    expect(root.dataset).toEqual({
      theme: "minimal",
      preset: "default",
      radius: "default",
      scale: "default",
      font: "default",
      layout: "full",
      scheme: DEFAULT_SCHEME,
      combDay: expect.stringMatching(/^[1-7]$/),
    });
  });

  it("首屏在绘制前迁移旧 hex 偏好，不改变其他外观维度", () => {
    const storage = new Map([
      [THEME_KEY, "hex"],
      [PRESET_KEY, "azure"],
      [MODE_KEY, "dark"],
    ]);
    const root = { dataset: {} as Record<string, string> };
    runInNewContext(appearanceScript, {
      document: { documentElement: root },
      localStorage: {
        getItem: (key: string) => storage.get(key),
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
    expect(root.dataset.theme).toBe("minimal");
    expect(root.dataset.preset).toBe("azure");
    expect(storage.get(THEME_KEY)).toBe("minimal");
    expect(storage.get(MODE_KEY)).toBe("dark");
  });

  it("旧偏好回写被禁止时仍使用简约，不阻断首屏其他维度", () => {
    const storage = new Map([
      [THEME_KEY, "hex"],
      [PRESET_KEY, "jade"],
      [LAYOUT_KEY, "centered"],
    ]);
    const root = { dataset: {} as Record<string, string> };
    runInNewContext(appearanceScript, {
      document: { documentElement: root },
      localStorage: {
        getItem: (key: string) => storage.get(key),
        setItem() {
          throw new Error("blocked write");
        },
      },
    });
    expect(root.dataset.theme).toBe("minimal");
    expect(root.dataset.preset).toBe("jade");
    expect(root.dataset.layout).toBe("centered");
    expect(storage.get(THEME_KEY)).toBe("hex");
  });

  it("首屏恢复七个维度并清除无效的明暗偏好", () => {
    const storage = new Map([
      [THEME_KEY, "classic"],
      [PRESET_KEY, "azure"],
      [RADIUS_KEY, "lg"],
      [SCALE_KEY, "sm"],
      [FONT_KEY, "serif"],
      [LAYOUT_KEY, "centered"],
      [SCHEME_KEY, "vivid-lime"],
      [MODE_KEY, "broken"],
    ]);
    const root = { dataset: {} as Record<string, string> };
    runInNewContext(appearanceScript, {
      document: { documentElement: root },
      localStorage: {
        getItem: (k: string) => storage.get(k),
        removeItem: (k: string) => storage.delete(k),
      },
    });
    expect(root.dataset).toEqual({
      theme: "classic",
      preset: "azure",
      radius: "lg",
      scale: "sm",
      font: "serif",
      layout: "centered",
      scheme: "vivid-lime",
      combDay: expect.stringMatching(/^[1-7]$/),
    });
    expect(storage.has(MODE_KEY)).toBe(false);
  });

  it("一个维度存的是非法值时，只回退那一维，不连累其它维度", () => {
    const storage = new Map([
      [THEME_KEY, "classic"],
      [PRESET_KEY, "not-a-real-preset"],
      [SCHEME_KEY, "not-a-real-scheme"],
    ]);
    const root = { dataset: {} as Record<string, string> };
    runInNewContext(appearanceScript, {
      document: { documentElement: root },
      localStorage: { getItem: (k: string) => storage.get(k) },
    });
    expect(root.dataset.theme).toBe("classic");
    expect(root.dataset.preset).toBe("default");
    expect(root.dataset.scheme).toBe("default");
  });


  const boot = (entries: [string, string][], opts: { path?: string; now?: Date } = {}) => {
    const storage = new Map(entries);
    const root = { dataset: {} as Record<string, string> };
    const RealDate = Date;
    const now = opts.now ?? new RealDate(2026, 11, 23, 10);
    const FixedDate = class extends RealDate {
      constructor() {
        super(now.getTime());
      }
    };
    runInNewContext(appearanceScript, {
      document: { documentElement: root },
      location: { pathname: opts.path ?? "/" },
      Date: FixedDate,
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      },
    });
    return { root, storage };
  };

  describe("每周配色的迁移规则", () => {

    it("风格、预设、方案三个键都没有 → 缺省方案（我们是每周轮换），不写回（以后改缺省还能跟着变）", () => {
      const { root, storage } = boot([]);
      expect(root.dataset.scheme).toBe(DEFAULT_SCHEME);
      expect(root.dataset.theme).toBe("minimal");
      expect(storage.has(SCHEME_KEY)).toBe(false);
    });

    it("只改过明暗、圆角、密度、字体、版面的人仍算没选过配色，这些设置照旧", () => {
      const { root } = boot([
        [MODE_KEY, "dark"],
        [RADIUS_KEY, "lg"],
        [SCALE_KEY, "sm"],
        [FONT_KEY, "serif"],
        [LAYOUT_KEY, "centered"],
      ]);
      expect(root.dataset.scheme).toBe(DEFAULT_SCHEME);
      expect(root.dataset.radius).toBe("lg");
      expect(root.dataset.scale).toBe("sm");
      expect(root.dataset.font).toBe("serif");
      expect(root.dataset.layout).toBe("centered");
    });

    it("存过风格或预设的老用户照旧，方案写回 default", () => {
      for (const entry of [
        [THEME_KEY, "apple"],
        [PRESET_KEY, "azure"],
      ] as [string, string][]) {
        const { root, storage } = boot([entry]);
        expect(root.dataset.scheme).toBe("default");
        expect(storage.get(SCHEME_KEY)).toBe("default");
      }
    });

    it("固定选了某一套（含 week-N、别的方案、default）不被每周轮换换掉", () => {
      for (const scheme of ["week-3", "vivid-lime", "default"]) {
        const { root, storage } = boot([[SCHEME_KEY, scheme]]);
        expect(root.dataset.scheme).toBe(scheme);
        expect(storage.get(SCHEME_KEY)).toBe(scheme);
      }
    });

    it("首屏按本地日期写 data-comb-day：周日 7、周一 1", () => {
      expect(boot([], { now: new Date(2026, 11, 27, 23, 59) }).root.dataset.combDay).toBe("7");
      expect(boot([], { now: new Date(2026, 11, 28, 0, 1) }).root.dataset.combDay).toBe("1");
    });

    it("缺省轮换时嵌入页固定周一初芽，不跟着星期、也不跟着本机存的选择变；缺省是别的方案时和其他页面一样", () => {
      for (const path of ["/embed", "/embed/", "/embed.html", "/embed/index.html"]) {
        const { root } = boot([[SCHEME_KEY, "week-5"]], {
          path,
          now: new Date(2026, 11, 26, 10),
        });
        expect(root.dataset.scheme).toBe(DEFAULT_SCHEME === "week" ? "week-1" : "week-5");
      }
      expect(boot([], { path: "/embedded-report" }).root.dataset.scheme).toBe(DEFAULT_SCHEME);
    });
  });
});
