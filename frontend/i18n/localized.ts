import type { Locale } from "./config";
export type LocalizedField = "name" | "label" | "title" | "description";
export type Localizations = Partial<Record<Locale, Partial<Record<LocalizedField, string | null>>>>;

export function localizedText(
  localizations: Localizations | null | undefined,
  field: LocalizedField,
  locale: Locale,
  fallback: string,
): string {
  const value = localizations?.[locale]?.[field];
  return typeof value === "string" && value.trim() !== "" ? value : fallback;
}
