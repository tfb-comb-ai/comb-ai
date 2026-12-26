"use client";
import { useSyncExternalStore } from "react";
import { i18n, getLocale, subscribeLocale, translate } from "@/i18n/runtime";
import { DEFAULT_UI_STRINGS, type UiStringResolver } from "@lightdash/common";
import english from "@/i18n/locales/en/lightdash.json";
import { UPSTREAM_UI_SOURCE_KEYS } from "./upstream-ui-sources";
import { formatRelative } from "@/lib/format";

export { useCallbackRef as useBiStableCallback } from "@mantine/hooks";


export function useBiLocale() {
  return useSyncExternalStore(subscribeLocale, getLocale, () => "zh-CN" as const);
}
export const biTranslate = (key: string, params?: Record<string, unknown>) =>
  translate(key, params);
export const nativeUiKey = (key: string) => `lightdash:native_${key.replace(/\./g, "_")}`;
export const resolveBiUiString: UiStringResolver = (key) =>
  i18n.exists(nativeUiKey(key)) ? translate(nativeUiKey(key)) : DEFAULT_UI_STRINGS[key];
const sourceKeys = new Map([
  ...Object.entries(english).map(([key, value]) => [value, key] as const),
  ...Object.entries(UPSTREAM_UI_SOURCE_KEYS),
]);

export function biTranslateSource(source: string) {
  const key = sourceKeys.get(source);
  return key ? biTranslate(`lightdash:${key}`) : source;
}
export function BiText({ i18nKey }: { i18nKey: string }) {
  useBiLocale();
  return <>{biTranslate(i18nKey)}</>;
}

export const biTimeAgo = (date: Date) =>
  formatRelative(Number.isNaN(date.getTime()) ? null : date.toISOString());
