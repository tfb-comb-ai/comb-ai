import { useCallback } from "react";
import { type UiStringKey, type UiStringResolver } from "@lightdash/common";
import { resolveBiUiString, useBiLocale } from "./i18n";
export { nativeUiKey, resolveBiUiString } from "./i18n";



export function useUiStrings(): UiStringResolver {
  const locale = useBiLocale();
  return useCallback((key: UiStringKey) => resolveBiUiString(key), [locale]);
}
export const useUiString = (key: UiStringKey): string => useUiStrings()(key);
