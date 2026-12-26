import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCALES } from "@/i18n/config";
import { setRuntimeLocale } from "@/i18n/runtime";
import { biTimeAgo } from "./i18n";

beforeAll(async () => {
  for (const locale of LOCALES) await setRuntimeLocale(locale);
  await setRuntimeLocale("zh-CN");
}, 60_000);
afterEach(() => setRuntimeLocale("zh-CN"));

describe("报表页头「最后编辑 …」按界面语言显示", () => {
  it("八种语言都不是上游的英文 “minutes ago”（英文除外）", async () => {
    const at = new Date(Date.now() - 12 * 60_000);
    for (const locale of LOCALES) {
      await setRuntimeLocale(locale);
      const text = biTimeAgo(at);
      expect(text).toContain("12");
      if (locale === "en") expect(text).toBe("12 minutes ago");
      else expect(text).not.toMatch(/ago/);
    }
    await setRuntimeLocale("zh-CN");
    expect(biTimeAgo(at)).toBe("12 分钟前");
    expect(biTimeAgo(new Date("bad"))).toBe("—");
  });
  it("上游 useTimeAgo 走 biTimeAgo 并订阅界面语言（重新同步上游时补丁丢了会红）", () => {
    const src = readFileSync(join(__dirname, "../frontend/hooks/useTimeAgo.ts"), "utf8");
    expect(src).not.toMatch(/formatDistanceToNow\(/);
    expect(src).toMatch(/biTimeAgo\(parsed\)/);
    expect(src).toMatch(/useBiLocale\(\)/);
  });
});
