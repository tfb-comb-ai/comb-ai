
export const LOCALES = ["zh-CN", "en", "ja", "ko", "fr", "de", "es", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "zh-CN";
export const LOCALE_OPTIONS: Record<Locale, { nativeName: string; flag: string }> = {
  "zh-CN": { nativeName: "简体中文", flag: "CN" },
  en: { nativeName: "English", flag: "GB" },
  ja: { nativeName: "日本語", flag: "JP" },
  ko: { nativeName: "한국어", flag: "KR" },
  fr: { nativeName: "Français", flag: "FR" },
  de: { nativeName: "Deutsch", flag: "DE" },
  es: { nativeName: "Español", flag: "ES" },
  "pt-BR": { nativeName: "Português (Brasil)", flag: "BR" },
};
export function normalizeLocale(value: unknown): Locale | null {
  if (typeof value !== "string") return null;
  const language = value.trim().toLowerCase().replaceAll("_", "-");
  if (language === "en" || language.startsWith("en-")) return "en";
  if (language === "zh" || language.startsWith("zh-")) return "zh-CN";
  if (language === "pt" || language.startsWith("pt-")) return "pt-BR";
  for (const locale of ["ja", "ko", "fr", "de", "es"] as const) {
    if (language === locale || language.startsWith(`${locale}-`)) return locale;
  }
  return null;
}
export function detectLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const locale = normalizeLocale(language);
    if (locale) return locale;
  }
  return DEFAULT_LOCALE;
}
