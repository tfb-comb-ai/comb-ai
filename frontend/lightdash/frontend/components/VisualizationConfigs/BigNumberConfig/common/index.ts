// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, biTranslateSource as shuziBiTranslateSource } from "@/lightdash/adapter/i18n";
import { ChineseCompacts, Compact, CompactConfigMap } from '@lightdash/common'; // SHUZI-PATCH

const bigNumberCompactOptions = [
    Compact.AUTO,
    Compact.THOUSANDS,
    Compact.MILLIONS,
    Compact.BILLIONS,
    Compact.TRILLIONS,
    Compact.AUTO_ZH, // SHUZI-PATCH
    ...ChineseCompacts, // SHUZI-PATCH
];

export const StyleOptions = [
    { value: '', get label() { return shuziBiTranslate("lightdash:native_dateZoom_none"); } },
    ...bigNumberCompactOptions.map((compact) => ({
        value: compact,
        get label() { return shuziBiTranslateSource(CompactConfigMap[compact].label); },
    })),
];
