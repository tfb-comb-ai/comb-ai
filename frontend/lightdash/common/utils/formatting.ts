// @ts-nocheck
// SHUZI-PATCH
import { formatDecimal, isExactFloatString } from '@/lightdash/adapter/format/decimal';
import { localUnits } from '@/lightdash/adapter/format/units'; // SHUZI-PATCH
import dayjs from 'dayjs';
import dayjsTimezone from 'dayjs/plugin/timezone';
import isPlainObject from 'lodash/isPlainObject';
import moment, { type MomentInput } from 'moment-timezone';
import {
    addLocale,
    format as formatWithExpression,
    isDateFormat,
    isTextFormat,
    isValidFormat,
} from 'numfmt';
import { LightdashParameters } from '../compiler/parameters';
import {
    Compact,
    CompactConfigMap,
    CustomFormatType,
    DimensionType,
    findCompactConfig,
    Format,
    IECByteCompacts,
    isCustomSqlDimension,
    isDimension,
    isField,
    isChineseCompact, // SHUZI-PATCH
    isFormat,
    isMetric,
    isTableCalculation,
    MetricType,
    NumberSeparator,
    TableCalculationType,
    type CompactOrAlias,
    type CustomDimension,
    type CustomFormat,
    type Dimension,
    type Field,
    type Item,
    type TableCalculation,
} from '../types/field';
import {
    hasFormatOptions,
    isAdditionalMetric,
    type AdditionalMetric,
} from '../types/metricQuery';
import { TimeFrames } from '../types/timeFrames';
import assertUnreachable from './assertUnreachable';
import { evaluateConditionalFormatExpression } from './conditionalFormatExpressions';
import { getItemType, isNumericItem } from './item';

dayjs.extend(dayjsTimezone);

export const currencies = [
    'USD',
    'EUR',
    'GBP',
    'JPY',
    'DKK',
    'CHF',
    'CAD',
    'AUD',
    'CNY',
    'ARS',
    'BRL',
    'CLP',
    'COP',
    'CZK',
    'HKD',
    'HUF',
    'INR',
    'ILS',
    'KRW',
    'MYR',
    'MXN',
    'MAD',
    'NZD',
    'NOK',
    'PHP',
    'PLN',
    'RUB',
    'SAR',
    'SGD',
    'ZAR',
    'SEK',
    'TWD',
    'THB',
    'TRY',
    'VND',
];

export const formatBoolean = <T>(v: T) =>
    ['True', 'true', 'yes', 'Yes', '1', 'T'].includes(`${v}`)
        ? 'True'
        : 'False';

export const getDateFormat = (
    timeInterval: TimeFrames | undefined = TimeFrames.DAY,
): string => {
    switch (timeInterval) {
        case TimeFrames.YEAR:
            return 'YYYY';
        case TimeFrames.QUARTER:
            return 'YYYY-[Q]Q';
        case TimeFrames.MONTH:
            return 'YYYY-MM';
        default:
            return 'YYYY-MM-DD';
    }
};

const getTimeFormat = (
    timeInterval: TimeFrames | undefined = TimeFrames.DAY,
): string => {
    let timeFormat: string;
    switch (timeInterval) {
        case TimeFrames.HOUR:
            timeFormat = 'HH';
            break;
        case TimeFrames.MINUTE:
            timeFormat = 'HH:mm';
            break;
        case TimeFrames.SECOND:
            timeFormat = 'HH:mm:ss';
            break;
        default:
            timeFormat = 'HH:mm:ss:SSS';
            break;
    }
    return `YYYY-MM-DD, ${timeFormat} (Z)`;
};


export const isMomentInput = (value: unknown): value is MomentInput =>
    typeof value === 'string' ||
    typeof value === 'number' ||
    value instanceof Date ||
    value instanceof moment ||
    value instanceof dayjs;





export const isTimestampString = (value: unknown): value is string =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value);

export function formatDate(
    date: MomentInput,
    timeInterval: TimeFrames = TimeFrames.DAY,
    convertToUTC: boolean = false,
    timezone?: string,
): string {
    let momentDate;
    if (timezone) {
        momentDate = moment.utc(date).tz(timezone);
    } else if (convertToUTC) {
        momentDate = moment.utc(date);
    } else {
        momentDate = moment(date);
    }

    if (!momentDate.isValid()) {
        return 'NaT';
    }

    return momentDate.format(getDateFormat(timeInterval));
}




export function formatTimestamp(
    value: MomentInput,
    timeInterval: TimeFrames | undefined = TimeFrames.MILLISECOND,
    convertToUTC: boolean = false,
    timezone?: string,
    displayTimezone?: string,
): string {
    let momentDate;
    if (timezone) {
        momentDate = moment.utc(value).tz(timezone);
    } else if (convertToUTC) {
        momentDate = moment.utc(value);
    } else {
        momentDate = moment(value);
    }

    if (!momentDate.isValid()) {
        return 'NaT';
    }

    if (!timezone && displayTimezone) {
        const offsetMinutes = moment.tz(value, displayTimezone).utcOffset();
        return momentDate
            .utcOffset(offsetMinutes, true)
            .format(getTimeFormat(timeInterval));
    }

    return momentDate.format(getTimeFormat(timeInterval));
}





export function toExcelWallClockDate(
    value: MomentInput,
    timezone: string,
): Date {
    return moment.tz(value, timezone).utc(true).toDate();
}





export const toIsoWithProjectOffset = (
    rawValue: unknown,
    timezone: string | undefined,
): string | undefined => {
    if (!timezone || timezone === 'UTC') return undefined;
    if (
        typeof rawValue !== 'string' &&
        typeof rawValue !== 'number' &&
        !(rawValue instanceof Date)
    ) {
        return undefined;
    }
    const m = moment.utc(rawValue);
    if (!m.isValid()) return undefined;
    return m.tz(timezone).toISOString(true);
};







export const shouldShiftItemTimezone = (
    item: Item | AdditionalMetric | undefined,
): boolean => {
    if (!item) return false;
    if (isDimension(item) && item.skipTimezoneConversion) return false;
    return getItemType(item) === DimensionType.TIMESTAMP;
};








export const isItemTimezoneAffected = (
    item: Item | AdditionalMetric | undefined,
): boolean => {
    if (!item) return false;
    if (isDimension(item) && item.skipTimezoneConversion) return false;
    const baseType =
        isDimension(item) && item.timeIntervalBaseDimensionType
            ? item.timeIntervalBaseDimensionType
            : getItemType(item);
    return baseType === DimensionType.TIMESTAMP;
};







export const isCalendarValueItem = (
    item: Item | AdditionalMetric | undefined,
): boolean => {
    if (!item) return false;
    return getItemType(item) === DimensionType.DATE;
};


export const isTemporalValue = (value: unknown): boolean =>
    value instanceof Date || isTimestampString(value);






export const getFormatterTimezone = (
    item: Item | AdditionalMetric | undefined,
    value: unknown,
    timezone: string | undefined,
): string | undefined => {
    if (!timezone) return undefined;
    if (isDimension(item) && item.skipTimezoneConversion) return undefined;
    if (isCalendarValueItem(item)) return undefined;
    if (shouldShiftItemTimezone(item)) return timezone;
    const type = item ? getItemType(item) : undefined;
    if (type === MetricType.MIN || type === MetricType.MAX) {
        const baseType = isMetric(item) ? item.baseDimensionType : undefined;
        if (baseType === DimensionType.DATE) return undefined;
        if (baseType === DimensionType.TIMESTAMP) return timezone;
        if (isTemporalValue(value)) return timezone;
    }
    return undefined;
};








export const formatTemporalCellForSpreadsheet = (
    item: Item | undefined,
    rawValue: unknown,
    timezone: string | undefined,
): string | undefined => {
    if (!isField(item)) return undefined;
    const isTimestamp = item.type === DimensionType.TIMESTAMP;
    const isDate = item.type === DimensionType.DATE;
    if (!isTimestamp && !isDate) return undefined;
    if (rawValue === null || rawValue === undefined || rawValue === '') {
        return undefined;
    }
    const shouldShift = !!timezone && shouldShiftItemTimezone(item);
    const m = shouldShift
        ? moment.utc(rawValue as MomentInput).tz(timezone!)
        : moment(rawValue as MomentInput);
    if (!m.isValid()) return undefined;
    return m.format(isTimestamp ? 'YYYY-MM-DD HH:mm:ss.SSS' : 'YYYY-MM-DD');
};

export function getLocalTimeDisplay(
    value: MomentInput,
    showTimezone: boolean = true,
): string {





    const tzString = showTimezone ? `(${dayjs.tz.guess()})` : '';
    return `${moment(value).format(`YYYY-MM-DD HH:mm`)} ${tzString}`;
}

export const formatDateWithPattern = (
    value: string | number,
    pattern: string,
): string => {
    const m = moment(value).utc();
    if (!m.isValid()) return String(value);
    return m.format(pattern);
};

export const parseDate = (
    str: string,
    timeInterval: TimeFrames | undefined = TimeFrames.DAY,
): Date => moment(str, getDateFormat(timeInterval)).toDate();



const calendarValueFormats = [
    TimeFrames.DAY,
    TimeFrames.MONTH,
    TimeFrames.QUARTER,
    TimeFrames.YEAR,
].map((timeInterval) => getDateFormat(timeInterval));





export const parseCalendarValueUTC = (value: string): Date | undefined => {
    const parsed = moment.utc(value, calendarValueFormats, true);
    return parsed.isValid() ? parsed.toDate() : undefined;
};




const naiveTimestampFormats = ['HH:mm', 'HH:mm:ss', 'HH:mm:ss.SSSSSS'].flatMap(
    (time) => [`YYYY-MM-DD ${time}`, `YYYY-MM-DD[T]${time}`],
);
const zonedTimestampFormats = naiveTimestampFormats.map(
    (format) => `${format}Z`,
);





export const parseTimestampValueUTC = (
    value: string,
): { date: Date; hasZone: boolean } | undefined => {
    const zoned = moment.utc(value, zonedTimestampFormats, true);
    if (zoned.isValid()) return { date: zoned.toDate(), hasZone: true };
    const naive = moment.utc(value, naiveTimestampFormats, true);
    if (naive.isValid()) return { date: naive.toDate(), hasZone: false };
    return undefined;
};




export const isUnambiguousTemporalString = (raw: unknown): raw is string => {
    if (typeof raw !== 'string') return false;
    const value = raw.trim();
    if (value !== '' && Number.isFinite(Number(value))) return false;
    return (
        parseTimestampValueUTC(value) !== undefined ||
        parseCalendarValueUTC(value) !== undefined
    );
};

export const parseTimestamp = (
    str: string,
    timeInterval: TimeFrames | undefined = TimeFrames.MILLISECOND,
): Date => moment(str, getTimeFormat(timeInterval)).toDate();

function getFormatNumberOptions(value: number, format?: CustomFormat) {
    const hasCurrency =
        format?.type === CustomFormatType.CURRENCY && format?.currency;
    const currencyOptions: Intl.NumberFormatOptions = hasCurrency
        ? { style: 'currency', currency: format.currency }
        : {};

    const round = format?.round;

    if (round === undefined) {

        return hasCurrency ? currencyOptions : {};
    }

    if (round < 0) {
        return {
            maximumSignificantDigits: Math.max(
                Math.floor(value).toString().length + round,
                1,
            ),
            maximumFractionDigits: 0,
            ...currencyOptions,
        };
    }

    const fractionDigits = Math.min(round, 20);
    return {
        maximumFractionDigits: fractionDigits,
        minimumFractionDigits: fractionDigits,
        ...currencyOptions,
    };
}

export function valueIsNaN(value: unknown) {
    if (typeof value === 'boolean') return true;

    return Number.isNaN(Number(value));
}

export function isNumber(value: unknown): value is number {
    return !valueIsNaN(value);
}









const NUMFMT_LOCALE_PERIOD_COMMA = 'ld-pc';
const NUMFMT_LOCALE_SPACE_PERIOD = 'ld-sp';
const NUMFMT_LOCALE_NO_SEPARATOR = 'ld-ns';
const NUMFMT_LOCALE_APOSTROPHE_PERIOD = 'ld-ap';
addLocale({ group: '.', decimal: ',' }, NUMFMT_LOCALE_PERIOD_COMMA);
addLocale({ group: ' ', decimal: '.' }, NUMFMT_LOCALE_SPACE_PERIOD);
addLocale({ group: '', decimal: '.' }, NUMFMT_LOCALE_NO_SEPARATOR);
addLocale({ group: "'", decimal: '.' }, NUMFMT_LOCALE_APOSTROPHE_PERIOD);




export function separatorToNumfmtLocale(
    separator: NumberSeparator | undefined,
): string | undefined {
    switch (separator) {
        case NumberSeparator.PERIOD_COMMA:
            return NUMFMT_LOCALE_PERIOD_COMMA;
        case NumberSeparator.SPACE_PERIOD:
            return NUMFMT_LOCALE_SPACE_PERIOD;
        case NumberSeparator.NO_SEPARATOR_PERIOD:
            return NUMFMT_LOCALE_NO_SEPARATOR;
        case NumberSeparator.APOSTROPHE_PERIOD:
            return NUMFMT_LOCALE_APOSTROPHE_PERIOD;
        case NumberSeparator.COMMA_PERIOD:
        case NumberSeparator.DEFAULT:
        case undefined:
            return undefined;
        default:
            return assertUnreachable(
                separator,
                `Unknown number separator ${separator}`,
            );
    }
}

export function formatNumberValue(
    value: number,
    format?: CustomFormat,
): string {
    const options = getFormatNumberOptions(value, format);
    const separator = format?.separator || NumberSeparator.DEFAULT;
    switch (separator) {
        case NumberSeparator.COMMA_PERIOD:
            return value.toLocaleString('en-US', options);
        case NumberSeparator.SPACE_PERIOD:
            return value.toLocaleString('en-US', options).replace(/,/g, ' ');
        case NumberSeparator.PERIOD_COMMA:

            return value.toLocaleString('de-DE', options);
        case NumberSeparator.NO_SEPARATOR_PERIOD:
            return value.toLocaleString('en-US', {
                ...options,
                useGrouping: false,
            });
        case NumberSeparator.APOSTROPHE_PERIOD:
            return value.toLocaleString('en-US', options).replace(/,/g, "'");
        case NumberSeparator.DEFAULT:

            return value.toLocaleString(undefined, options);
        default:
            return assertUnreachable(separator, 'Unknown separator');
    }
}



const isStructuredValue = (value: unknown): boolean =>
    Array.isArray(value) || isPlainObject(value);

const formatStructuredValue = (value: unknown): string =>
    isStructuredValue(value) ? JSON.stringify(value) : `${value}`;

export function applyDefaultFormat(value: unknown) {
    if (value === null) return '∅';
    if (value === undefined) return '-';


    if (isStructuredValue(value)) return JSON.stringify(value);
    const shuziDecimal = formatDecimal(value); // SHUZI-PATCH
    if (shuziDecimal !== undefined) return shuziDecimal; // SHUZI-PATCH
    if (!isNumber(value)) {
        return `${value}`;
    }

    return formatNumberValue(value);
}

export function getCustomFormatFromLegacy({
    format,
    compact,
    round,
}: {
    format?: Format | string;
    compact?: CompactOrAlias;
    round?: number;
}): CustomFormat {
    switch (format) {
        case Format.EUR:
        case Format.GBP:
        case Format.USD:
        case Format.JPY:
        case Format.DKK:
            return {
                type: CustomFormatType.CURRENCY,
                currency: format.toUpperCase(),
                compact,
                round,
            };
        case Format.KM:
        case Format.MI:
            return {
                type: CustomFormatType.NUMBER,
                suffix: ` ${format}`,
                compact,
                round,
            };
        case Format.SI:
            return {
                type: CustomFormatType.NUMBER,
                compact: Compact.AUTO,
                round,
            };
        case Format.PERCENT:
            return {
                type: CustomFormatType.PERCENT,
                compact,
                round,
            };
        case Format.ID:
            return {
                type: CustomFormatType.ID,
            };
        default:
            return {
                type: CustomFormatType.NUMBER,
                round,
                compact,
            };
    }
}

export function hasFormatting(
    item:
        | Field
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | undefined,
): boolean {
    if (!item) return false;
    if (hasFormatOptions(item)) {
        return true;
    }
    if (isTableCalculation(item)) {
        return item.format !== undefined;
    }
    if (isDimension(item) || isMetric(item)) {
        return (
            item.format !== undefined ||
            item.compact !== undefined ||
            item.round !== undefined
        );
    }
    return false;
}





export function getEffectiveSeparator(
    item:
        | Field
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | undefined,
): NumberSeparator | undefined {
    if (!item) return undefined;
    if (hasFormatOptions(item) && item.formatOptions.separator) {
        return item.formatOptions.separator;
    }
    if (isTableCalculation(item) && item.format?.separator) {
        return item.format.separator;
    }
    if ('separator' in item && item.separator) {
        return item.separator;
    }
    return undefined;
}






export function getFormatExpressionLocale(
    item:
        | Field
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | undefined,
): string | undefined {
    return separatorToNumfmtLocale(getEffectiveSeparator(item));
}

export function getCustomFormat(
    item:
        | Field
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | undefined,
): CustomFormat | undefined {
    if (!item) return undefined;

    let base: CustomFormat | undefined;
    if (hasFormatOptions(item)) {
        base = item.formatOptions;
    } else if (isTableCalculation(item)) {
        base = item.format;
    } else {




        const legacyFormat = {
            ...('format' in item &&
                item.format != null && {
                    format: item.format,
                }),
            ...('compact' in item &&
                item.compact != null && {
                    compact: item.compact,
                }),
            ...('round' in item &&
                item.round != null && {
                    round: item.round,
                }),
        };


        if (Object.keys(legacyFormat).length > 0 || isNumericItem(item)) {
            base = getCustomFormatFromLegacy(legacyFormat);
        }
    }

    if (!base) return undefined;



    if (!base.separator) {
        const separator = getEffectiveSeparator(item);
        if (separator && separator !== NumberSeparator.DEFAULT) {
            return { ...base, separator };
        }
    }
    return base;
}

function applyCompact(
    value: unknown,
    format?: CustomFormat,
): {
    compactValue: number;
    compactSuffix: string;
} {
    if (format?.compact === undefined)
        return { compactValue: Number(value), compactSuffix: '' };

    if (format.compact === Compact.AUTO || format.compact === Compact.AUTO_ZH) { // SHUZI-PATCH
        const numberValue = Number(value);
        const compactConfig = (
            format.compact === Compact.AUTO_ZH // SHUZI-PATCH
                ? [Compact.YI, Compact.BAIWAN, Compact.WAN, Compact.QIAN, Compact.BAI] // SHUZI-PATCH
                : [
                      Compact.TRILLIONS,
                      Compact.BILLIONS,
                      Compact.MILLIONS,
                      Compact.THOUSANDS,
                  ]
        )
            .map((compact) => CompactConfigMap[compact])
            .find(
                ({ orderOfMagnitude }) =>
                    Math.abs(numberValue) >= 10 ** orderOfMagnitude,
            );

        if (compactConfig) {
            return {
                compactValue: compactConfig.convertFn(numberValue),
                compactSuffix: compactConfig.suffix,
            };
        }

        return { compactValue: numberValue, compactSuffix: '' };
    }

    const compactConfig = findCompactConfig(format.compact);

    if (compactConfig) {
        const compactValue = compactConfig.convertFn(Number(value));
        const compactSuffix = format.compact ? compactConfig.suffix : '';

        return { compactValue, compactSuffix };
    }

    return { compactValue: Number(value), compactSuffix: '' };
}




const stripDanglingDecimalSeparator = (
    formatted: string,
    expression: string,
): string =>
    /\.#/.test(expression)
        ? formatted.replace(/(\d)[.,](?=\D|$)/, '$1')
        : formatted;

export function formatValueWithExpression(
    expression: string,
    value: unknown,
    locale?: string,
    timezone?: string,
) {
    if (typeof value === 'string' && !isExactFloatString(value)) { // SHUZI-PATCH
        const shuziDecimal = formatDecimal(value); // SHUZI-PATCH
        if (shuziDecimal !== undefined) return shuziDecimal; // SHUZI-PATCH
    } // SHUZI-PATCH
    try {
        let sanitizedValue = value;


        const localeOptions = locale ? { locale } : undefined;

        if (typeof value === 'bigint') {
            if (
                value <= Number.MAX_SAFE_INTEGER &&
                value >= Number.MIN_SAFE_INTEGER
            ) {
                sanitizedValue = Number(value);
            } else {
                throw new Error(
                    "Can't format value as BigInt is out of safe integer range",
                );
            }
        }


        const binaryByteUnits = IECByteCompacts.map(
            (compact) => CompactConfigMap[compact].suffix,
        );
        const binarySuffixMatch = binaryByteUnits.find((unit) =>
            expression.includes(`"${unit}"`),
        );
        if (binarySuffixMatch && !valueIsNaN(Number(sanitizedValue))) {
            const compactConfig = Object.values(CompactConfigMap).find(
                (config) =>
                    config.suffix === binarySuffixMatch &&
                    IECByteCompacts.includes(config.compact),
            );

            if (compactConfig) {
                const convertedValue = compactConfig.convertFn(
                    Number(sanitizedValue),
                );
                const baseExpression = expression.replace(
                    `"${binarySuffixMatch}"`,
                    '',
                );
                const formattedNumber = stripDanglingDecimalSeparator(
                    formatWithExpression(
                        baseExpression,
                        convertedValue,
                        localeOptions,
                    ),
                    baseExpression,
                );
                return `${formattedNumber}${binarySuffixMatch}`;
            }
        }


        if (isDateFormat(expression)) {
            if (!isMomentInput(sanitizedValue)) {
                return 'NaT';
            }






            const dateForExpression = timezone
                ? moment.utc(sanitizedValue).tz(timezone).utc(true).toDate()
                : moment.utc(sanitizedValue).toDate();
            return formatWithExpression(expression, dateForExpression, {
                ignoreTimezone: true,
            });
        }


        if (isTextFormat(expression)) {



            if (expression.trim() === '@') {
                return `${sanitizedValue}`;
            }
            return formatWithExpression(expression, sanitizedValue);
        }


        return valueIsNaN(Number(sanitizedValue))
            ? `${value}`
            : stripDanglingDecimalSeparator(
                  formatWithExpression(
                      expression,
                      Number(sanitizedValue),
                      localeOptions,
                  ),
                  expression,
              );
    } catch (e) {
        // eslint-disable-next-line no-console
        console.error('Error formatting value with expression', e);
        return `${value}`;
    }
}

export function applyCustomFormat(
    value: unknown,
    format?: CustomFormat | undefined,
    timezone?: string,
): string {
    format = localUnits(format); // SHUZI-PATCH
    if (format?.type === undefined) return applyDefaultFormat(value);
    const shuziDecimal = formatDecimal(value, format); // SHUZI-PATCH
    if (shuziDecimal !== undefined) return shuziDecimal; // SHUZI-PATCH

    if (value === '') return '';



    const effectiveTimezone = isTemporalValue(value) ? timezone : undefined;

    if (
        value instanceof Date &&
        ![CustomFormatType.DATE, CustomFormatType.TIMESTAMP].includes(
            format.type,
        )
    ) {
        return formatTimestamp(value, undefined, false, effectiveTimezone);
    }



    if (effectiveTimezone && isTimestampString(value)) {
        switch (format.type) {
            case CustomFormatType.DATE:
                return formatDate(
                    value,
                    format?.timeInterval,
                    false,
                    effectiveTimezone,
                );
            case CustomFormatType.TIMESTAMP:
                return formatTimestamp(
                    value,
                    format?.timeInterval,
                    false,
                    effectiveTimezone,
                );
            case CustomFormatType.CUSTOM:
                return formatValueWithExpression(
                    format.custom || '',
                    value,
                    separatorToNumfmtLocale(format.separator),
                    effectiveTimezone,
                );
            default:
                break;
        }
    }

    if (valueIsNaN(value) || value === null) {
        return applyDefaultFormat(value);
    }

    switch (format.type) {
        case CustomFormatType.ID:
            return `${value}`;
        case CustomFormatType.DEFAULT:
            return applyDefaultFormat(value);

        case CustomFormatType.PERCENT:
            const formatted = formatNumberValue(Number(value) * 100, format);
            return `${formatted}%`;
        case CustomFormatType.CURRENCY:
            const { compactValue, compactSuffix } = applyCompact(value, format);

            const currencyFormatted = formatNumberValue(
                compactValue,
                format,
            ).replace(/\u00A0/, ' ');

            return `${currencyFormatted}${compactSuffix}`;
        case CustomFormatType.DATE:
            return formatDate(
                value,
                format?.timeInterval,
                false,
                effectiveTimezone,
            );
        case CustomFormatType.TIMESTAMP:
            return formatTimestamp(
                value,
                format?.timeInterval,
                false,
                effectiveTimezone,
            );
        case CustomFormatType.NUMBER:
            const prefix = format.prefix || '';
            const suffix = format.suffix || '';
            const {
                compactValue: compactNumber,
                compactSuffix: compactNumberSuffix,
            } = applyCompact(value, format);

            const numberFormatted = formatNumberValue(compactNumber, format);

            return `${prefix}${numberFormatted}${compactNumberSuffix}${suffix}`;
        case CustomFormatType.BYTES_SI:
        case CustomFormatType.BYTES_IEC: {
            const {
                compactValue: bytesCompactValue,
                compactSuffix: bytesCompactSuffix,
            } = applyCompact(value, format);
            return `${formatNumberValue(
                bytesCompactValue,
                format,
            )}${bytesCompactSuffix}`;
        }
        case CustomFormatType.CUSTOM:
            return formatValueWithExpression(
                format.custom || '',
                value,
                separatorToNumfmtLocale(format.separator),
                effectiveTimezone,
            );
        default:
            return assertUnreachable(
                format.type,
                `Table calculation format type ${format.type} is not valid`,
            );
    }
}





function isValidFormatWithParameters(formatString: string): boolean {

    const hasPlaceholders = formatString.includes('${');

    if (!hasPlaceholders) {
        return isValidFormat(formatString);
    }




    const withoutPlaceholders = formatString.replace(/\$\{[^}]+\}/g, '');

    return isValidFormat(withoutPlaceholders);
}

export function hasValidFormatExpression<
    T extends
        | Field
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | Dimension,
>(item: T | undefined): item is T & { format: string } {

    if (!item || !('format' in item) || !item.format) {
        return false;
    }

    return (
        (isField(item) || isAdditionalMetric(item)) &&
        typeof item.format === 'string' &&
        !isFormat(item.format) &&
        isValidFormatWithParameters(item.format)
    );
}



const escapeTextLiteral = (text: string): string =>
    text
        .split('"')
        .map((part) => (part ? `"${part}"` : ''))
        .join('\\"');

const customFormatConversionFnMap: Record<
    string,
    (formatExpression: string, format: CustomFormat) => string
> = {
    separator: (formatExpression, format) => {
        if (
            !format.separator ||
            format.separator !== NumberSeparator.NO_SEPARATOR_PERIOD
        ) {


            return `#,##0`;
        }
        return formatExpression;
    },
    currency: (formatExpression, format) => {
        if (format.currency) {
            const mockAmount = 1;
            const mockCurrencyValue = new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: format.currency,
            }).format(mockAmount);

            const currencySymbolPrefix = mockCurrencyValue
                .substring(0, mockCurrencyValue.indexOf(mockAmount.toString()))
                .replace(/\u00A0/, ' ');
            return `[$${currencySymbolPrefix}]${formatExpression}`;
        }
        return formatExpression;
    },
    prefix: (formatExpression, format) => {
        if (format.prefix) {
            return `${escapeTextLiteral(format.prefix)}${formatExpression}`;
        }
        return formatExpression;
    },
    round: (formatExpression, format) => {



        let round: number | null = null;
        if (format.round !== undefined) {
            round = format.round;
        } else if (
            format.type === CustomFormatType.CURRENCY &&
            format.currency
        ) {
            const mockCurrencyValue = new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: format.currency,
            }).format(1);

            round = mockCurrencyValue.includes('.')
                ? mockCurrencyValue.split('.')[1].length
                : 0;
        }

        if (round === null) {
            return `${formatExpression}.###`;
        }

        if (round > 0) {
            return `${formatExpression}.${'0'.repeat(round)}`;
        }
        return formatExpression;
    },
    compact: (formatExpression, format) => {
        if (format.compact) {
            if (format.compact === Compact.AUTO) {
                return formatExpression;
            }

            const compactConfig = findCompactConfig(format.compact);
            if (compactConfig) {

                const isBinaryByteUnit = IECByteCompacts.includes(
                    compactConfig.compact,
                );

                if (isBinaryByteUnit) {
                    return `${formatExpression}"${compactConfig.suffix}"`;
                }
                return `${formatExpression}${','.repeat(
                    compactConfig.orderOfMagnitude / 3,
                )}"${compactConfig.suffix}"`;
            }
        }
        return formatExpression;
    },
    percentage: (formatExpression) => `${formatExpression}%`,
    suffix: (formatExpression, format) => {
        if (format.suffix) {
            return `${formatExpression}${escapeTextLiteral(format.suffix)}`;
        }
        return formatExpression;
    },
};




const hasDynamicCompact = (format: CustomFormat) =>
    (format.compact === Compact.AUTO &&
        (format.type === CustomFormatType.NUMBER ||
            format.type === CustomFormatType.CURRENCY ||
            format.type === CustomFormatType.BYTES_SI ||
            format.type === CustomFormatType.BYTES_IEC)) ||
    // SHUZI-PATCH
    (isChineseCompact(format.compact) && // SHUZI-PATCH
        (format.type === CustomFormatType.NUMBER || // SHUZI-PATCH
            format.type === CustomFormatType.CURRENCY)); // SHUZI-PATCH




const hasMagnitudeRound = (format: CustomFormat) =>
    format.round !== undefined &&
    format.round < 0 &&
    (format.type === CustomFormatType.NUMBER ||
        format.type === CustomFormatType.CURRENCY ||
        format.type === CustomFormatType.PERCENT ||
        format.type === CustomFormatType.BYTES_SI ||
        format.type === CustomFormatType.BYTES_IEC);



const getDateFormatExpression = (
    timeInterval: TimeFrames | undefined = TimeFrames.DAY,
): string | null => {
    switch (timeInterval) {
        case TimeFrames.YEAR:
            return 'yyyy';
        case TimeFrames.QUARTER:
            return null;
        case TimeFrames.MONTH:
            return 'yyyy-mm';
        default:
            return 'yyyy-mm-dd';
    }
};



const getTimestampFormatExpression = (
    timeInterval: TimeFrames | undefined,
): string | null => {
    switch (timeInterval) {
        case TimeFrames.HOUR:
            return 'yyyy-mm-dd, hh';
        case TimeFrames.MINUTE:
            return 'yyyy-mm-dd, hh:mm';
        case TimeFrames.SECOND:
            return 'yyyy-mm-dd, hh:mm:ss';
        default:
            return null;
    }
};

export function convertCustomFormatToFormatExpression(
    format: CustomFormat,
): string | null {
    if (hasDynamicCompact(format) || hasMagnitudeRound(format)) {
        return null;
    }


    let defaultFormatExpression: string | null = null;
    let conversions: Array<string> = [];
    switch (format.type) {
        case CustomFormatType.CUSTOM: {

            return format.custom || null;
        }
        case CustomFormatType.DEFAULT: {


            return '#,##0.###';
        }
        case CustomFormatType.CURRENCY: {
            defaultFormatExpression = '0';
            conversions = ['separator', 'currency', 'round', 'compact'];
            break;
        }
        case CustomFormatType.PERCENT: {
            defaultFormatExpression = '0';
            conversions = ['separator', 'round', 'percentage'];
            break;
        }
        case CustomFormatType.NUMBER: {
            defaultFormatExpression = `0`;
            conversions = ['separator', 'prefix', 'round', 'compact', 'suffix'];
            break;
        }
        case CustomFormatType.BYTES_SI: {
            defaultFormatExpression = '0';
            conversions = ['separator', 'round', 'compact'];
            break;
        }
        case CustomFormatType.BYTES_IEC: {


            defaultFormatExpression = '0';
            conversions = ['separator', 'round', 'compact'];
            break;
        }
        case CustomFormatType.ID: {


            return '@';
        }
        case CustomFormatType.DATE: {
            return getDateFormatExpression(format.timeInterval);
        }
        case CustomFormatType.TIMESTAMP: {
            return getTimestampFormatExpression(format.timeInterval);
        }
        default: {
            return assertUnreachable(
                format.type,
                `Cannot recognise ${format.type} format type`,
            );
        }
    }
    if (defaultFormatExpression === null) {
        return defaultFormatExpression;
    }

    return conversions.reduce<string>(
        (expression, fnKey) =>
            customFormatConversionFnMap[fnKey](expression, format),
        defaultFormatExpression,
    );
}












export function getFieldFormatOverrideProps(formatOptions: CustomFormat): {
    format: string | undefined;
    formatOptions?: CustomFormat;
    separator: NumberSeparator | undefined;
} {
    const formatExpression =
        convertCustomFormatToFormatExpression(formatOptions);
    if (formatExpression === null) {
        return {
            format: undefined,
            formatOptions,
            separator: formatOptions.separator,
        };
    }
    return {


        format: formatExpression,
        separator: formatOptions.separator,
    };
}



export function formatExpressionHasParameters(format: string): boolean {
    return (
        format.includes(`\${${LightdashParameters.PREFIX_SHORT}`) ||
        format.includes(`\${${LightdashParameters.PREFIX}`)
    );
}

export function getFormatExpression(
    item: Item | AdditionalMetric,
): string | undefined {
    if (hasValidFormatExpression(item)) {
        return item.format;
    }




    if (isDimension(item) && item.timeInterval === TimeFrames.YEAR_NUM) {
        return undefined;
    }

    const customFormat = getCustomFormat(item);
    return customFormat
        ? convertCustomFormatToFormatExpression(customFormat) || undefined
        : undefined;
}

export function getExcelFormatExpression(
    item: Item | AdditionalMetric,
): string | undefined {
    const formatExpression = getFormatExpression(item);
    if (
        formatExpression === '#,##0.###' &&
        isMetric(item) &&
        [MetricType.COUNT, MetricType.COUNT_DISTINCT].includes(item.type) &&
        !hasFormatting(item)
    ) {
        return '#,##0';
    }

    return formatExpression;
}

export function formatItemValue(
    item:
        | Field
        | Dimension
        | AdditionalMetric
        | TableCalculation
        | CustomDimension
        | undefined,
    value: unknown,
    convertToUTC?: boolean,
    parameters?: Record<string, unknown>,
    timezone?: string,
    displayTimezone?: string,
): string {
    if (value === null) return '∅';
    if (value === undefined) return '-';
    if (item) {

        const effectiveTimezone = getFormatterTimezone(item, value, timezone);

        if (hasValidFormatExpression(item)) {


            const separatorLocale = getFormatExpressionLocale(item);

            const hasParameterPlaceholders = formatExpressionHasParameters(
                item.format,
            );


            if (hasParameterPlaceholders) {

                if (parameters) {
                    const formatExpression =
                        evaluateConditionalFormatExpression(
                            item.format,
                            parameters,
                        );
                    try {
                        const result = formatValueWithExpression(
                            formatExpression,
                            value,
                            separatorLocale,
                            effectiveTimezone,
                        );
                        return result;
                    } catch (error) {

                        return applyDefaultFormat(value);
                    }
                } else {

                    return applyDefaultFormat(value);
                }
            }


            try {
                const result = formatValueWithExpression(
                    item.format,
                    value,
                    separatorLocale,
                    effectiveTimezone,
                );
                return result;
            } catch (error) {

            }
        }

        const customFormat = getCustomFormat(item);

        if (isCustomSqlDimension(item) || 'type' in item) {
            const type = getItemType(item);





            if (
                (type === TableCalculationType.DATE ||
                    type === TableCalculationType.TIMESTAMP) &&
                customFormat?.type === CustomFormatType.CUSTOM &&
                customFormat.custom &&
                isMomentInput(value)
            ) {
                try {
                    return formatValueWithExpression(
                        customFormat.custom,
                        value,
                        separatorToNumfmtLocale(customFormat.separator),
                        effectiveTimezone,
                    );
                } catch {

                }
            }

            switch (type) {
                case TableCalculationType.STRING:
                case DimensionType.STRING:
                case MetricType.STRING:
                    return formatStructuredValue(value);
                case DimensionType.BOOLEAN:
                case MetricType.BOOLEAN:
                case TableCalculationType.BOOLEAN:
                    return formatBoolean(value);
                case DimensionType.DATE:
                case MetricType.DATE:
                case TableCalculationType.DATE: {


                    return isMomentInput(value)
                        ? formatDate(
                              value,
                              isDimension(item) ? item.timeInterval : undefined,
                              convertToUTC,
                              effectiveTimezone,
                          )
                        : 'NaT';
                }
                case DimensionType.TIMESTAMP:
                case MetricType.TIMESTAMP:
                case TableCalculationType.TIMESTAMP:
                    return isMomentInput(value)
                        ? formatTimestamp(
                              value,
                              isDimension(item) ? item.timeInterval : undefined,
                              convertToUTC,
                              effectiveTimezone,
                              displayTimezone,
                          )
                        : 'NaT';
                case MetricType.MAX:
                case MetricType.MIN: {
                    const baseType = isMetric(item)
                        ? item.baseDimensionType
                        : undefined;






                    if (
                        timezone &&
                        baseType === DimensionType.DATE &&
                        isTemporalValue(value)
                    ) {
                        return formatDate(
                            value,
                            isMetric(item)
                                ? item.baseDimensionTimeInterval
                                : undefined,
                            true,
                            undefined,
                        );
                    }


                    const formatType = customFormat?.type;
                    const userChoseDisplayFormat =
                        formatType === CustomFormatType.DATE ||
                        formatType === CustomFormatType.TIMESTAMP ||
                        formatType === CustomFormatType.CUSTOM;
                    if (isTemporalValue(value) && !userChoseDisplayFormat) {
                        return formatTimestamp(
                            value,
                            undefined,
                            convertToUTC,
                            effectiveTimezone,
                            displayTimezone,
                        );
                    }
                    break;
                }
                case DimensionType.NUMBER:
                    if (
                        isDimension(item) &&
                        item.timeInterval &&
                        item.timeInterval === TimeFrames.YEAR_NUM
                    ) {
                        return `${value}`;
                    }
                    break;
                default:
            }
        }

        return applyCustomFormat(value, customFormat, effectiveTimezone);
    }

    return applyDefaultFormat(value);
}
