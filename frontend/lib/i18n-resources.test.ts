import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/i18n/config";
import { NAMESPACES } from "@/i18n/runtime";
const baseKey = (key: string) => key.replace(/_(zero|one|two|few|many|other)$/, "");
const tokens = (value: string) =>
  [...value.matchAll(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{[A-Za-z_][A-Za-z0-9_.]*\}/g)]
    .map(([token]) => token)
    .sort();
const braces = (value: string) => (value.match(/[{}]/g) ?? []).sort();
const readBundle = (locale: string, ns: string): Record<string, string> =>
  JSON.parse(
    readFileSync(new URL(`../i18n/locales/${locale}/${ns}.json`, import.meta.url), "utf8"),
  );
describe("translation resources", () => {
  for (const ns of NAMESPACES) {
    const source = readBundle("en", ns);
    for (const locale of LOCALES) {
      it(`${ns}: ${locale} covers source keys and interpolation parameters`, () => {
        const target = readBundle(locale, ns);
        const covered = new Set(Object.keys(target).map(baseKey));
        for (const [key, value] of Object.entries(source)) {
          expect(covered.has(baseKey(key)), key).toBe(true);
          const translation = target[key] ?? target[baseKey(key)];
          expect(translation?.trim(), key).toBeTruthy();
          expect(tokens(translation), key).toEqual(tokens(value));
          expect(braces(translation), key).toEqual(braces(value));
        }
        for (const [key, value] of Object.entries(target)) {
          expect(value.trim(), key).not.toBe("");
          const original = source[key] ?? source[`${baseKey(key)}_other`] ?? source[baseKey(key)];

          if (original) expect(tokens(value), key).toEqual(tokens(original));
        }
      });
    }
  }
});
