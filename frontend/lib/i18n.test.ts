import { afterEach, describe, expect, it } from "vitest";
import { normalizeLocale, detectLocale } from "@/i18n/config";
import { getLocale, setRuntimeLocale, translate } from "@/i18n/runtime";
import { LocalePreferences } from "@/i18n/preferences";
import { formatRelative, formatAmount } from "./format";
import { localizedText } from "@/i18n/localized";
function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}
afterEach(() => setRuntimeLocale("zh-CN"));
describe("language selection", () => {
  it("maps supported browser variants and rejects arbitrary values", () => {
    expect(normalizeLocale("en-GB")).toBe("en");
    expect(normalizeLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(normalizeLocale("xx")).toBeNull();
    expect(detectLocale(["xx", "en-AU"])).toBe("en");
    expect(detectLocale([])).toBe("zh-CN");
    for (const [variant, expected] of [
      ["ja-JP", "ja"],
      ["ko-KR", "ko"],
      ["fr-CA", "fr"],
      ["de-DE", "de"],
      ["es-MX", "es"],
      ["pt-BR", "pt-BR"],
      ["pt", "pt-BR"],
    ]) {
      expect(normalizeLocale(variant)).toBe(expected);
      expect(detectLocale([variant, "en"])).toBe(expected);
    }
  });
  it("switches a shared instance with Chinese fallback and safe interpolation", async () => {
    expect(translate("common:language")).toBe("语言");
    await setRuntimeLocale("en");
    expect(getLocale()).toBe("en");
    expect(translate("common:language")).toBe("Language");
    expect(translate("common:saveFailed", { message: "<script>test</script>" })).toContain(
      "<script>test</script>",
    );
  });
  it("loads actual translations for every locale before switching and keeps the last selection", async () => {
    for (const [locale, language] of [
      ["ja", "言語"],
      ["ko", "언어"],
      ["fr", "Langue"],
      ["de", "Sprache"],
      ["es", "Idioma"],
      ["pt-BR", "Idioma"],
    ] as const) {
      await setRuntimeLocale(locale);
      expect(getLocale()).toBe(locale);
      expect(translate("common:language")).toBe(language);
      expect(translate("common:currentLanguage", { language: "test" })).toContain("test");
    }
    await Promise.all([setRuntimeLocale("fr"), setRuntimeLocale("ja"), setRuntimeLocale("en")]);
    expect(getLocale()).toBe("en");
    expect(translate("common:language")).toBe("Language");

  }, 30_000);
  it("keeps accounts and guest preferences separate", () => {
    const prefs = new LocalePreferences(storage(), ["zh-CN"]);
    prefs.select("en");
    prefs.bind("tenant:alice");
    expect(prefs.locale).toBe("en");
    prefs.select("en");
    prefs.bind("tenant:bob");
    expect(prefs.locale).toBe("zh-CN");
    prefs.bind("tenant:alice");
    expect(prefs.locale).toBe("en");
    prefs.bind(null);
    expect(prefs.locale).toBe("en");
  });
  it("ignores an old remote response after a click or an account switch", () => {
    const prefs = new LocalePreferences(storage(), ["zh-CN"]);
    prefs.bind("tenant:alice");
    const old = prefs.ticket();
    prefs.select("en");
    expect(prefs.restore(old, "zh-CN")).toBe(false);
    expect(prefs.locale).toBe("en");
    const alice = prefs.ticket();
    prefs.bind("tenant:bob");
    expect(prefs.restore(alice, "en")).toBe(false);
    expect(prefs.locale).toBe("zh-CN");
  });
  it("handles unavailable browser storage", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const prefs = new LocalePreferences(blocked, ["en-US"]);
    expect(prefs.locale).toBe("en");
    expect(() => prefs.select("zh-CN")).not.toThrow();
  });
});
describe("business labels", () => {
  it("selects only the requested localized field and preserves raw fallback", () => {
    const l = { en: { label: "Asset valuation" }, "zh-CN": { description: "口径" } };
    expect(localizedText(l, "label", "en", "资产估值")).toBe("Asset valuation");
    expect(localizedText(l, "label", "zh-CN", "资产估值")).toBe("资产估值");
    expect(localizedText(l, "name", "en", "Valuation.total_value")).toBe("Valuation.total_value");
    expect(localizedText({ en: { label: "" } }, "label", "en", "原文")).toBe("原文");
  });
});

it("uses English relative time while retaining exact decimal strings", async () => {
  await setRuntimeLocale("en");
  const now = new Date("2026-10-01T12:00:00Z");
  expect(formatRelative("2026-10-01T11:59:00Z", now.getTime())).toBe("1 minute ago");
  expect(formatRelative("2026-10-01T11:58:00Z", now.getTime())).toBe("2 minutes ago");
  expect(formatAmount("123456789012345678.129", { scale: 3, grouping: false })).toBe(
    "123456789012345678.129",
  );
});
