import type { Locale } from "./config";
import { localizedText, type Localizations, type LocalizedField } from "./localized";


export function localizedRecordField(
  record: unknown,
  field: LocalizedField,
  locale: Locale,
): string {
  if (!record || typeof record !== "object") return "";
  const value = record as Record<string, unknown>;
  const fallback = typeof value[field] === "string" ? value[field] : "";
  const localizations = value.localizations as Localizations | undefined;
  return localizedText(
    localizations,
    field,
    locale,
    field === "label" ? localizedText(localizations, "title", locale, fallback) : fallback,
  );
}


export function queryColumnLabel(
  column: { name: string; label?: string | null; localizations?: Localizations },
  locale: Locale,
): string {
  const fallback = column.label || column.name;
  return localizedText(
    column.localizations,
    "label",
    locale,
    localizedText(
      column.localizations,
      "title",
      locale,
      localizedText(column.localizations, "name", locale, fallback),
    ),
  );
}
