import { createInstance } from "i18next";
import { DEFAULT_LOCALE, LOCALES, normalizeLocale, type Locale } from "./config";
import commonZh from "./locales/zh-CN/common.json";
import commonEn from "./locales/en/common.json";
import hostZh from "./locales/zh-CN/host.json";
import hostEn from "./locales/en/host.json";
import lightdashZh from "./locales/zh-CN/lightdash.json";
import lightdashEn from "./locales/en/lightdash.json";
import errorsZh from "./locales/zh-CN/errors.json";
import errorsEn from "./locales/en/errors.json";
export const NAMESPACES = ["common", "host", "lightdash", "errors"] as const;
type Bundle = Record<(typeof NAMESPACES)[number], Record<string, string>>;
const bundleLoaders: Partial<Record<Locale, () => Promise<Bundle>>> = {
  ja: async () => {
    const [common, host, lightdash, errors] = await Promise.all([
      import("./locales/ja/common.json"),
      import("./locales/ja/host.json"),
      import("./locales/ja/lightdash.json"),
      import("./locales/ja/errors.json"),
    ]);
    return {
      common: common.default,
      host: host.default,
      lightdash: lightdash.default,
      errors: errors.default,
    };
  },
  ko: async () => {
    const [common, host, lightdash, errors] = await Promise.all([
      import("./locales/ko/common.json"),
      import("./locales/ko/host.json"),
      import("./locales/ko/lightdash.json"),
      import("./locales/ko/errors.json"),
    ]);
    return {
      common: common.default,
      host: host.default,
      lightdash: lightdash.default,
      errors: errors.default,
    };
  },
  fr: async () => {
    const [common, host, lightdash, errors] = await Promise.all([
      import("./locales/fr/common.json"),
      import("./locales/fr/host.json"),
      import("./locales/fr/lightdash.json"),
      import("./locales/fr/errors.json"),
    ]);
    return {
      common: common.default,
      host: host.default,
      lightdash: lightdash.default,
      errors: errors.default,
    };
  },
  de: async () => {
    const [common, host, lightdash, errors] = await Promise.all([
      import("./locales/de/common.json"),
      import("./locales/de/host.json"),
      import("./locales/de/lightdash.json"),
      import("./locales/de/errors.json"),
    ]);
    return {
      common: common.default,
      host: host.default,
      lightdash: lightdash.default,
      errors: errors.default,
    };
  },
  es: async () => {
    const [common, host, lightdash, errors] = await Promise.all([
      import("./locales/es/common.json"),
      import("./locales/es/host.json"),
      import("./locales/es/lightdash.json"),
      import("./locales/es/errors.json"),
    ]);
    return {
      common: common.default,
      host: host.default,
      lightdash: lightdash.default,
      errors: errors.default,
    };
  },
  "pt-BR": async () => {
    const [common, host, lightdash, errors] = await Promise.all([
      import("./locales/pt-BR/common.json"),
      import("./locales/pt-BR/host.json"),
      import("./locales/pt-BR/lightdash.json"),
      import("./locales/pt-BR/errors.json"),
    ]);
    return {
      common: common.default,
      host: host.default,
      lightdash: lightdash.default,
      errors: errors.default,
    };
  },
};
export const i18n = createInstance();
void i18n.init({
  lng: DEFAULT_LOCALE,
  fallbackLng: { "zh-CN": ["en"], en: [DEFAULT_LOCALE], default: ["en", DEFAULT_LOCALE] },
  supportedLngs: [...LOCALES],
  load: "currentOnly",
  initAsync: false,
  defaultNS: "common",
  ns: [...NAMESPACES],
  resources: {
    "zh-CN": {
      common: commonZh,
      host: hostZh,
      lightdash: lightdashZh,
      errors: errorsZh,
    },
    en: {
      common: commonEn,
      host: hostEn,
      lightdash: lightdashEn,
      errors: errorsEn,
    },
  },

  interpolation: { escapeValue: false },
  returnEmptyString: false,
});
export function getLocale(): Locale {
  return normalizeLocale(i18n.language) ?? DEFAULT_LOCALE;
}
export function translate(key: string, params: Record<string, unknown> = {}): string {
  const resolved = key.startsWith("errors.") ? "errors:" + key.slice(7) : key;
  return String(i18n.t(resolved, params));
}
const loading = new Map<Locale, Promise<void>>();
let selection = 0;
export async function loadLocale(locale: Locale): Promise<void> {
  const loader = bundleLoaders[locale];
  if (!loader || i18n.hasResourceBundle(locale, "common")) return;
  let pending = loading.get(locale);
  if (!pending) {
    pending = loader()
      .then((bundle) => {
        for (const ns of NAMESPACES) i18n.addResourceBundle(locale, ns, bundle[ns], true, true);
      })
      .finally(() => loading.delete(locale));
    loading.set(locale, pending);
  }
  await pending;
}
export async function setRuntimeLocale(locale: Locale): Promise<void> {
  const ticket = ++selection;

  if (!i18n.hasResourceBundle(locale, "common")) await loadLocale(locale);

  if (ticket === selection) await i18n.changeLanguage(locale);
}
export function subscribeLocale(listener: () => void): () => void {
  i18n.on("languageChanged", listener);
  return () => {
    i18n.off("languageChanged", listener);
  };
}
