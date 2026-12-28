import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  BRAND_PRESETS,
  COMB_PATH,
  CUSTOM_LOGO_MAX_BYTES,
  customLogoUrl,
  faviconHref,
  isBrandLogoId,
  presetIconSvg,
  readBrandCache,
  writeBrandCache,
} from "./brand";
import { activeHref } from "./nav";
import { resolveSettingsRoute } from "./settings-route";
import { settingsNavigationFor } from "./settings-navigation";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function stubStorage(store: Record<string, string> | "broken") {
  const storage =
    store === "broken"
      ? {
          getItem: () => {
            throw new Error("denied");
          },
          setItem: () => {
            throw new Error("denied");
          },
        }
      : {
          getItem: (key: string) => store[key] ?? null,
          setItem: (key: string, value: string) => void (store[key] = value),
        };
  (globalThis as { window?: unknown }).window = { localStorage: storage };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});


describe("品牌预设", () => {
  it("预设与后端契约里的 BrandLogoId 一一对应", () => {
    const contract = read("../../backend/contracts/system_branding.py");
    const literal = /BrandLogoId = Literal\[([^\]]+)\]/.exec(contract)?.[1] ?? "";
    const backend = [...literal.matchAll(/"(\w+)"/g)].map((m) => m[1]);
    expect(backend.sort()).toEqual([...BRAND_PRESETS, "custom"].sort());
  });

  it("上传大小上限与后端一致", () => {
    const contract = read("../../backend/contracts/system_branding.py");
    expect(contract).toContain(`CUSTOM_LOGO_MAX_BYTES = ${CUSTOM_LOGO_MAX_BYTES / 1024} * 1024`);
  });
});

describe("标签页图标", () => {
  it("每个预设都是一份完整的 SVG，梳子系的带着梳子路径", () => {
    for (const id of BRAND_PRESETS) {
      const svg = presetIconSvg(id);
      expect(svg.startsWith("<svg xmlns=")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
    }
    expect(presetIconSvg("comb")).toContain(COMB_PATH);
    expect(presetIconSvg("seal")).toContain(COMB_PATH);
    expect(presetIconSvg("seal")).toContain("#c73b1f");
    expect(presetIconSvg("shuzi")).toContain("梳");
    expect(presetIconSvg("shuzi")).not.toContain(COMB_PATH);
  });

  it("静态图标 app/icon.svg 和 comb 预设一致（没取到品牌设置前浏览器显示的就是它）", () => {
    expect(read("../app/icon.svg").trim()).toBe(presetIconSvg("comb"));
  });

  it("预设用 data URL，自定义图片用带版本号的接口地址", () => {
    const href = faviconHref({ logo: "seal", custom_version: null });
    expect(href.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(href.slice("data:image/svg+xml,".length))).toBe(
      presetIconSvg("seal"),
    );
    expect(faviconHref({ logo: "custom", custom_version: "ab12cd34ef56" })).toBe(
      "/api/v1/system-branding/logo?v=ab12cd34ef56",
    );
  });

  it("图片换了，地址就变；没有版本号时不带查询串", () => {
    expect(customLogoUrl("aaa")).not.toBe(customLogoUrl("bbb"));
    expect(customLogoUrl(null)).toBe("/api/v1/system-branding/logo");
    expect(customLogoUrl("a b&c")).toBe("/api/v1/system-branding/logo?v=a%20b%26c");
  });
});

describe("本地缓存只用来抢第一帧", () => {
  it("写进去什么、读出来什么", () => {
    stubStorage({});
    expect(readBrandCache()).toBeNull();
    writeBrandCache({ logo: "shuzi", custom_version: null });
    expect(readBrandCache()).toEqual({ logo: "shuzi", custom_version: null });
    writeBrandCache({ logo: "custom", custom_version: "abc" });
    expect(readBrandCache()).toEqual({ logo: "custom", custom_version: "abc" });
  });

  it("坏数据一律当作没有缓存，而不是抛错或画出奇怪的标识", () => {
    for (const raw of [
      "not json",
      "null",
      '{"logo":"rainbow"}',
      '{"logo":"valuation","custom_version":null}',
      '{"logo":"custom"}',
      '{"logo":"custom","custom_version":5}',
    ]) {
      stubStorage({ "shuzi:system-branding:v1": raw });
      expect(readBrandCache(), raw).toBeNull();
    }
  });

  it("存储不可用（隐私模式、被禁用）时读写都静默跳过", () => {
    stubStorage("broken");
    expect(readBrandCache()).toBeNull();
    expect(() => writeBrandCache({ logo: "comb", custom_version: null })).not.toThrow();
  });

  it("没有 window（服务端渲染）时返回 null", () => {
    expect(readBrandCache()).toBeNull();
    expect(() => writeBrandCache({ logo: "comb", custom_version: null })).not.toThrow();
  });

  it("只认四个合法的标识值", () => {
    expect(["comb", "seal", "shuzi", "custom"].every(isBrandLogoId)).toBe(true);
    expect([undefined, null, "", "Comb", "valuation", 1].some(isBrandLogoId)).toBe(false);
  });
});

describe("设置里的入口", () => {
  it("品牌标识挂在平台范围，只有管理员看得到", () => {
    expect(resolveSettingsRoute("/settings/branding")).toMatchObject({
      scope: "platform",
      section: "branding",
    });
    const admin = settingsNavigationFor("platform", "admin");
    expect(admin.find((item) => item.section === "branding")).toMatchObject({
      labelKey: "common:settings.section.branding",
      group: "operations",
    });
    expect(settingsNavigationFor("platform", "viewer")).toEqual([]);

    expect(activeHref("/settings/branding")).toBe(activeHref("/settings/timezone"));
  });
});
