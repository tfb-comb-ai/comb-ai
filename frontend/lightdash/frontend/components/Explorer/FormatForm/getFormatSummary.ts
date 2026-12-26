// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, biTranslateSource as shuziBiTranslateSource } from "@/lightdash/adapter/i18n";
import {
    CustomFormatType,
    findCompactConfig,
    NumberSeparator,
    timeFrameConfigs,
    type CustomFormat,
} from '@lightdash/common';

export const getFormatTypeLabel = (type: CustomFormatType): string => {
    switch (type) {
        case CustomFormatType.BYTES_SI:
            return shuziBiTranslate("lightdash:format_bytes_si");
        case CustomFormatType.BYTES_IEC:
            return shuziBiTranslate("lightdash:format_bytes_iec");
        case CustomFormatType.DATE:
            return shuziBiTranslate("lightdash:ui_date_0aac9844");
        case CustomFormatType.TIMESTAMP:
            return shuziBiTranslate("lightdash:ui_timestamp_2727649d");
        case CustomFormatType.DEFAULT:
            return shuziBiTranslate("lightdash:native_filters_summary_default");
        case CustomFormatType.PERCENT:
            return shuziBiTranslate("lightdash:ui_percent_ae0bb9a5");
        case CustomFormatType.CURRENCY:
            return shuziBiTranslate("lightdash:ui_currency_9020ea69");
        case CustomFormatType.NUMBER:
            return shuziBiTranslate("lightdash:ui_number_913c1a62");
        case CustomFormatType.ID:
            return 'ID';
        case CustomFormatType.CUSTOM:
            return shuziBiTranslate("lightdash:ui_custom_f22813ad");
        default:
            return type;
    }
};

const separatorExamples: Partial<Record<NumberSeparator, string>> = {
    [NumberSeparator.COMMA_PERIOD]: '100,000.00',
    [NumberSeparator.SPACE_PERIOD]: '100 000.00',
    [NumberSeparator.PERIOD_COMMA]: '100.000,00',
    [NumberSeparator.NO_SEPARATOR_PERIOD]: '100000.00',
    [NumberSeparator.APOSTROPHE_PERIOD]: "100'000.00",
};

const describeDecimals = (round: number | undefined): string | null => {
    if (round === undefined) return null;
    return round === 1 ? shuziBiTranslate("lightdash:format_decimals_one") : shuziBiTranslate("lightdash:format_decimals", {v0: String(round)});
};


export const describeCustomFormat = (format: CustomFormat): string => {
    const parts: string[] = [];
    switch (format.type) {
        case CustomFormatType.CURRENCY:
            parts.push(
                format.currency ? shuziBiTranslate("lightdash:format_currency_summary", {v0: String(format.currency)}) : shuziBiTranslate("lightdash:ui_currency_9020ea69"),
            );
            break;
        case CustomFormatType.CUSTOM:
            parts.push(format.custom ? shuziBiTranslate("lightdash:format_custom_summary", {v0: String(format.custom)}) : shuziBiTranslate("lightdash:ui_custom_f22813ad"));
            break;
        default:
            parts.push(getFormatTypeLabel(format.type));
    }
    const decimals = describeDecimals(format.round);
    if (decimals) parts.push(decimals);
    const compact = format.compact ? findCompactConfig(format.compact) : null;
    if (compact) parts.push(shuziBiTranslateSource(compact.label).toLowerCase());
    const separator = format.separator
        ? separatorExamples[format.separator]
        : undefined;
    if (separator) parts.push(shuziBiTranslate("lightdash:format_separator_summary", {v0: String(separator)}));
    if (format.prefix) parts.push(shuziBiTranslate("lightdash:format_prefix_summary", {v0: String(format.prefix)}));
    if (format.suffix) parts.push(shuziBiTranslate("lightdash:format_suffix_summary", {v0: String(format.suffix.trim())}));
    if (format.timeInterval) {
        parts.push(shuziBiTranslateSource(timeFrameConfigs[format.timeInterval].getLabel()));
    }
    return parts.join(', ');
};
