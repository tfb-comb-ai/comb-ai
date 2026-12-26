import { describe, expect, it } from "vitest";
import { DEFAULT_UI_STRINGS } from "@lightdash/common";
import zh from "@/i18n/locales/zh-CN/lightdash.json";
import en from "@/i18n/locales/en/lightdash.json";
import { nativeUiKey } from "./native-ui";

describe("上游公开 UI resolver 词表", () => {
  it("所有 native UI 键都有双语资源，并保留插值 tokens", () => {
    const chinese = zh as Record<string, string>;
    const english = en as Record<string, string>;
    const tokens = (value: string) =>
      [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const [key, value] of Object.entries(DEFAULT_UI_STRINGS)) {
      const resource = nativeUiKey(key).slice("lightdash:".length);
      expect(english[resource], key).toBe(value);
      expect(chinese[resource], key).toBeTruthy();
      expect(tokens(chinese[resource]), key).toEqual(tokens(value));
    }
  });
});
