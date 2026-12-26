// @ts-nocheck
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import {
    type DefaultLabelFormatterCallbackParams,
    type LineSeriesOption,
    type TooltipComponentFormatterCallback,
} from 'echarts';
import { toNumber } from 'lodash';
import {
    isField,
    isTableCalculation,
    isTimeBasedDimension,
    type ItemsMap,
} from '../../types/field';
import { type ParametersValuesMap } from '../../types/parameters';
import { type ResultRow } from '../../types/results';
import {
    hashFieldReference,
    TooltipSortByOptions,
    type PivotReference,
    type TooltipSortBy,
} from '../../types/savedCharts';
import { TimeFrames } from '../../types/timeFrames';
import { formatDateWithPattern, formatItemValue } from '../../utils/formatting';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import {
    StackType,
    type EChartsSeries,
    type PivotValuesColumn,
} from '../types';
import {
    formatCartesianTooltipRow,
    formatColorIndicator,
    formatTooltipHeader,
    formatTooltipValue,
    getTooltipDivider,
} from './styles/tooltipStyles';
import { getFormattedValue } from './valueFormatter';

dayjs.extend(utc);








export function translatePivotRef(
    userRef: string,
    pivotValuesColumnsMap: Record<string, PivotValuesColumn> | undefined,
): string | undefined {
    if (!pivotValuesColumnsMap) return undefined;

    const parts = userRef.split('.');
    if (parts.length < 3 || parts.length % 2 !== 1) return undefined;

    const metric = parts[0];
    const pivotPairs: { field: string; value: string }[] = [];
    for (let i = 1; i < parts.length; i += 2) {
        pivotPairs.push({ field: parts[i], value: parts[i + 1] });
    }

    const match = Object.entries(pivotValuesColumnsMap).find(([, column]) => {
        if (column.referenceField !== metric) return false;
        if (column.pivotValues.length !== pivotPairs.length) return false;
        return pivotPairs.every((pair) =>
            column.pivotValues.some(
                (pv) =>
                    pv.referenceField === pair.field &&
                    String(pv.value) === pair.value,
            ),
        );
    });
    return match?.[0];
}




function extractCellValue(cell: unknown): unknown {
    if (cell && typeof cell === 'object' && 'value' in cell) {
        return (cell as { value?: { raw?: unknown } }).value?.raw;
    }
    return cell;
}












export const findPivotColumnFromSeriesRef = (
    ref: string,
    params: Pick<TooltipFormatterParams, 'seriesIndex'>[],
    series: EChartsSeries[] | undefined,
    pivotValuesColumnsMap: Record<string, PivotValuesColumn> | undefined,
    hiddenSeriesPivotRefs?: PivotReference[],
): string | undefined => {
    if (!series) return undefined;



    let hoveredPivotValues: PivotReference['pivotValues'] | undefined;
    for (const { seriesIndex } of params) {
        const s =
            typeof seriesIndex === 'number' ? series[seriesIndex] : undefined;
        if (s?.pivotReference?.pivotValues?.length) {
            hoveredPivotValues = s.pivotReference.pivotValues;
            break;
        }
    }


    const pivotRefsToSearch: PivotReference[] = series
        .map((s) => s.pivotReference)
        .filter((pr): pr is PivotReference => !!pr);

    if (hiddenSeriesPivotRefs) {
        pivotRefsToSearch.push(...hiddenSeriesPivotRefs);
    }




    const hovered = hoveredPivotValues ?? [];
    const matchingRef = pivotRefsToSearch.find((pivotRef) => {
        if (pivotRef.field !== ref) return false;
        const seriesPivotValues = pivotRef.pivotValues ?? [];
        return (
            seriesPivotValues.length === hovered.length &&
            seriesPivotValues.every((pv, i) => pv.value === hovered[i]?.value)
        );
    });

    if (!matchingRef || !pivotValuesColumnsMap) return undefined;

    const pivotColumn = Object.entries(pivotValuesColumnsMap).find(
        ([, col]) =>
            col.referenceField === ref &&
            col.pivotValues.length === (matchingRef.pivotValues?.length ?? 0) &&
            col.pivotValues.every(
                (pv, i) => pv.value === matchingRef.pivotValues?.[i]?.value,
            ),
    );

    return pivotColumn?.[0];
};




const computePreviousPeriodDate = (
    currentDateStr: string | number,
    granularity: string,
    periodOffset: number,
): string | null => {
    try {
        const currentDate = dayjs.utc(currentDateStr);
        if (!currentDate.isValid()) return null;

        let previousDate: dayjs.Dayjs;

        switch (granularity.toUpperCase()) {
            case TimeFrames.DAY:
                previousDate = currentDate.subtract(periodOffset, 'day');
                break;
            case TimeFrames.WEEK:
                previousDate = currentDate.subtract(periodOffset, 'week');
                break;
            case TimeFrames.MONTH:
                previousDate = currentDate.subtract(periodOffset, 'month');
                break;
            case TimeFrames.QUARTER:
                previousDate = currentDate.subtract(periodOffset * 3, 'month');
                break;
            case TimeFrames.YEAR:
                previousDate = currentDate.subtract(periodOffset, 'year');
                break;
            default:
                return null;
        }


        switch (granularity.toUpperCase()) {
            case TimeFrames.DAY:
            case TimeFrames.WEEK:
                return previousDate.format('MMM D, YYYY');
            case TimeFrames.MONTH:
                return previousDate.format('MMM YYYY');
            case TimeFrames.QUARTER: {

                const quarter = Math.floor(previousDate.month() / 3) + 1;
                return `Q${quarter} ${previousDate.year()}`;
            }
            case TimeFrames.YEAR:
                return previousDate.format('YYYY');
            default:
                return previousDate.format('MMM YYYY');
        }
    } catch {
        return null;
    }
};


type TooltipFormatterParams = DefaultLabelFormatterCallbackParams & {
    axisId: string;
    axisIndex: number;
    axisType: string;
    axisValue: string | number;
    axisValueLabel: string;
};

type TooltipCtx = {
    flipAxes: boolean;
    mode: 'stack100' | 'stackRegular' | 'plain';
    dataMode: 'dataset' | 'tuple';
};





export interface TooltipParam {
    seriesName?: string;
    marker?: string;
    encode?: {
        x?: string | number | (string | number)[];
        y?: string | number | (string | number)[];
    };
    dimensionNames?: string[];
    data?: Record<string, unknown>;
    value?: Record<string, unknown> | unknown[];
    axisValue?: string | number;
    axisValueLabel?: string | number;
    name?: string;
}

type TooltipParams = TooltipParam | TooltipParam[];

type GetDimensionNameFn = (param: TooltipParam) => string | undefined;









const getTooltipCtx = (
    params: (TooltipFormatterParams | TooltipParam)[],
    stackValue: string | boolean | undefined,
    flipAxes: boolean | undefined,
): TooltipCtx => {
    const v0 = params?.[0]?.value;
    const dataMode: TooltipCtx['dataMode'] =
        v0 && typeof v0 === 'object' && !Array.isArray(v0)
            ? 'dataset'
            : 'tuple';

    let mode: TooltipCtx['mode'] = 'plain';
    if (stackValue === StackType.PERCENT) {
        mode = 'stack100';
    } else if (stackValue) {
        mode = 'stackRegular';
    }

    return { flipAxes: !!flipAxes, mode, dataMode };
};

const getRawVal = (
    param: TooltipFormatterParams,
    dim: string | undefined,
    yIdx: number | undefined,
    ctx: TooltipCtx,
) => {
    const v = param.value;
    if (Array.isArray(v)) {
        if (typeof yIdx === 'number') return v[yIdx];

        if (ctx.dataMode === 'tuple' && ctx.mode === 'stackRegular') {
            return ctx.flipAxes ? v[0] : v[1];
        }
        return undefined;
    }
    if (v && typeof v === 'object' && dim) {

        return v[dim as keyof typeof v];
    }


    return typeof v === 'object' ? undefined : v;
};








const getHeader = (
    params: (TooltipFormatterParams | TooltipParam)[],
    itemsMap?: ItemsMap,
    xFieldId?: string,
    timezone?: string,
    displayTimezone?: string,
): string => {
    const firstParam = params[0];




    const rawAxisValue = firstParam?.axisValue;
    if (timezone && itemsMap && xFieldId) {
        const formatViaTz = (v: unknown) =>
            getFormattedValue(
                v,
                xFieldId,
                itemsMap,
                true,
                undefined,
                undefined,
                timezone,
            );
        if (rawAxisValue != null) return formatViaTz(rawAxisValue);
        if (Array.isArray(firstParam?.value) && firstParam.value[0] != null) {
            return formatViaTz(firstParam.value[0]);
        }
        const datasetValue =
            firstParam?.value &&
            typeof firstParam.value === 'object' &&
            !Array.isArray(firstParam.value)
                ? (firstParam.value as Record<string, unknown>)[xFieldId]
                : undefined;
        if (datasetValue != null) return formatViaTz(datasetValue);
    }





    if (displayTimezone && itemsMap && xFieldId) {
        if (rawAxisValue != null) {
            return getFormattedValue(
                rawAxisValue,
                xFieldId,
                itemsMap,
                true,
                undefined,
                undefined,
                undefined,
                displayTimezone,
            );
        }
        if (Array.isArray(firstParam?.value) && firstParam.value[0] != null) {
            return getFormattedValue(
                firstParam.value[0],
                xFieldId,
                itemsMap,
                true,
                undefined,
                undefined,
                undefined,
                displayTimezone,
            );
        }
        const datasetValue =
            firstParam?.value &&
            typeof firstParam.value === 'object' &&
            !Array.isArray(firstParam.value)
                ? (firstParam.value as Record<string, unknown>)[xFieldId]
                : undefined;
        if (datasetValue != null) {
            return getFormattedValue(
                datasetValue,
                xFieldId,
                itemsMap,
                true,
                undefined,
                undefined,
                displayTimezone,
            );
        }
    }


    const standardHeader = firstParam?.axisValueLabel ?? firstParam?.name;



    if (standardHeader) {
        return String(standardHeader);
    }



    if (rawAxisValue !== undefined && rawAxisValue !== null) {
        if (itemsMap && xFieldId) {
            return getFormattedValue(rawAxisValue, xFieldId, itemsMap, true);
        }
        return String(rawAxisValue);
    }


    if (firstParam?.value && Array.isArray(firstParam.value)) {

        const xValue = firstParam.value[0];
        if (xValue !== undefined && xValue !== null) {

            if (itemsMap && xFieldId) {
                return getFormattedValue(
                    xValue,
                    xFieldId,
                    itemsMap,
                    true,
                    undefined,
                    undefined,
                    timezone,
                );
            }
            return String(xValue);
        }
    }

    return '';
};

const extractColor = (marker: unknown): string => {
    const s = typeof marker === 'string' ? marker : '';
    const m = s.match(/background-color:\s*([^;'"]+)/);
    return m ? m[1].trim() : '#000';
};

const unwrapValue = (v: unknown): unknown => {
    if (v && typeof v === 'object') {
        if ('value' in v) return unwrapValue(v.value);
        if ('raw' in v) return v.raw;
        if ('formatted' in v) return v.formatted;
    }
    return v;
};

type AxisKey = 'x' | 'y';




const getDimFromEncodeAxis = (
    encode:
        | TooltipFormatterParams['encode']
        | EChartsSeries['encode']
        | undefined,
    dimensionNames?: string[],
    axis: AxisKey = 'y',
): string | undefined => {
    if (!encode) return undefined;
    const e = encode[axis];

    if (typeof e === 'string') return e;
    if (Array.isArray(e) && typeof e[0] === 'number') {
        const idx = e[0];
        return dimensionNames && typeof idx === 'number'
            ? dimensionNames[idx]
            : undefined;
    }
    if (typeof e === 'number' && dimensionNames) {
        return dimensionNames[e];
    }
    return undefined;
};

const getValueIdxFromEncode = (
    encode:
        | TooltipFormatterParams['encode']
        | EChartsSeries['encode']
        | undefined,
    ctx: TooltipCtx,
    flipAxes?: boolean,
): number | undefined => {
    const axis: AxisKey = flipAxes ? 'x' : 'y';
    if (!encode) {
        let result: number | undefined;

        if (ctx.dataMode === 'tuple' && ctx.mode === 'stackRegular') {
            result = flipAxes ? 0 : 1;
        }
        return result;
    }
    const e = encode[axis];
    if (typeof e === 'number') return e;
    if (Array.isArray(e) && typeof e[0] === 'number') return e[0];

    if (ctx.dataMode === 'tuple' && ctx.mode === 'stackRegular') {
        return flipAxes ? 0 : 1;
    }
    return undefined;
};

export const isLineSeriesOption = (obj: unknown): obj is LineSeriesOption =>
    typeof obj === 'object' && obj !== null && 'showSymbol' in obj;


































export function createStack100TooltipFormatter(
    originalValues: Map<string, Map<string, number>>,
    getDimensionName: GetDimensionNameFn,
    xAxisField: string,
    itemsMap?: ItemsMap,
    xAxisDateFormat?: string,
    timezone?: string,
    displayTimezone?: string,
    pivotValuesColumnsMap?: Record<string, PivotValuesColumn>,
    parameters?: ParametersValuesMap,
) {
    return (params: TooltipParams) => {
        if (!Array.isArray(params)) return '';

        let header: string;
        const firstParam = params[0];

        if (xAxisDateFormat) {

            const rawDatasetValue = (
                firstParam?.value as Record<string, unknown> | undefined
            )?.[xAxisField];
            const rawValue = rawDatasetValue ?? firstParam?.axisValue;
            header =
                rawValue != null
                    ? formatDateWithPattern(
                          rawValue as string | number,
                          xAxisDateFormat,
                      )
                    : getHeader(
                          params,
                          itemsMap,
                          xAxisField,
                          timezone,
                          displayTimezone,
                      );
        } else {
            header = getHeader(
                params,
                itemsMap,
                xAxisField,
                timezone,
                displayTimezone,
            );
        }

        const rowsHtml = params
            .map((param) => {
                const { seriesName = '', marker = '' } = param;
                const dimensionName = getDimensionName(param);

                if (!dimensionName) return '';



                const valueObject =
                    param.data ||
                    (typeof param.value === 'object' &&
                    !Array.isArray(param.value)
                        ? param.value
                        : undefined);

                if (!valueObject || typeof valueObject !== 'object') return '';

                const percentage = valueObject[dimensionName];





                if (percentage === undefined) return '';


                const rawXValue = String(valueObject[xAxisField] ?? '');
                const originalValue =
                    originalValues?.get(rawXValue)?.get(dimensionName) || 0;


                const percentageStr =
                    typeof percentage === 'number' && !Number.isNaN(percentage)
                        ? `${percentage.toFixed(1)}%`
                        : '0.0%';
                const countStr =
                    // eslint-disable-next-line no-nested-ternary
                    typeof originalValue !== 'number'
                        ? '0'
                        : itemsMap
                          ? getFormattedValue(
                                originalValue,
                                dimensionName,
                                itemsMap,
                                undefined,
                                pivotValuesColumnsMap,
                                parameters,
                                timezone,
                                displayTimezone,
                            )
                          : originalValue.toLocaleString();

                const colorIndicator = formatColorIndicator(
                    extractColor(marker),
                );
                return formatCartesianTooltipRow(
                    colorIndicator,
                    seriesName,
                    formatTooltipValue(`${percentageStr} (${countStr})`),
                );
            })
            .filter(Boolean)
            .join('');



        if (!rowsHtml) return '';

        const divider = getTooltipDivider();

        return `${formatTooltipHeader(header)}${divider}${rowsHtml}`;
    };
}












export function transformToPercentageStacking<
    T extends Record<string, unknown>,
>(
    rows: T[],
    xAxisField: string,
    yFieldRefs: string[],
): {
    transformedResults: T[];
    originalValues: Map<string, Map<string, number>>;
} {
    const originalValues = new Map<string, Map<string, number>>();
    const totals = new Map<string, number>();





    rows.forEach((row) => {
        const xValue = String(row[xAxisField]);
        let total = 0;

        yFieldRefs.forEach((yField) => {
            if (row[yField] === undefined) return;
            const value = toNumber(row[yField]) || 0;
            total += value;


            if (!originalValues.has(xValue)) {
                originalValues.set(xValue, new Map());
            }
            originalValues.get(xValue)!.set(yField, value);
        });

        totals.set(xValue, total);
    });



    const transformedResults = rows.map((row) => {
        const xValue = String(row[xAxisField]);
        const total = totals.get(xValue) || 1;
        const newRow = { ...row };

        yFieldRefs.forEach((yField) => {
            if (row[yField] === undefined) return;
            const value = toNumber(row[yField]) || 0;
            (newRow as Record<string, unknown>)[yField] = (value / total) * 100;
        });

        return newRow;
    });

    return { transformedResults, originalValues };
}





export const buildSqlRunnerCartesianTooltipFormatter =
    ({
        stackValue,
        flipAxes,
        xFieldId,
        originalValues,
        xAxisDateFormat,
    }: {
        stackValue: string | boolean | undefined;
        flipAxes: boolean | undefined;
        xFieldId: string | undefined;
        originalValues?: Map<string, Map<string, number>> | undefined;
        xAxisDateFormat?: string;
    }): TooltipComponentFormatterCallback<
        TooltipFormatterParams | TooltipFormatterParams[]
    > =>
    (params) => {
        if (!Array.isArray(params)) return '';

        const ctx = getTooltipCtx(params, stackValue, flipAxes);


        if (ctx.mode === 'stack100' && xFieldId && originalValues) {
            return createStack100TooltipFormatter(
                originalValues,
                (param) => {
                    const { encode, dimensionNames } = param;
                    if (!dimensionNames || !encode) return undefined;
                    if (flipAxes) return dimensionNames[1];
                    const yIndex = Array.isArray(encode.y)
                        ? encode.y[0]
                        : encode.y;
                    return typeof yIndex === 'number'
                        ? dimensionNames[yIndex]
                        : undefined;
                },
                xFieldId,
                undefined,
                xAxisDateFormat,
            )(params as TooltipParam[]);
        }

        let header: string;
        if (xAxisDateFormat && xFieldId) {



            const firstParam = params[0];
            const rawValue =
                (firstParam?.value as Record<string, unknown> | undefined)?.[
                    xFieldId
                ] ?? firstParam?.axisValue;
            header =
                rawValue != null
                    ? formatDateWithPattern(
                          rawValue as string | number,
                          xAxisDateFormat,
                      )
                    : getHeader(params, undefined, xFieldId);
        } else {
            header = getHeader(params, undefined, xFieldId);
        }


        const rowsHtml = params
            .map((param) => {
                const { marker, seriesName, dimensionNames, encode } = param;

                const metricAxis: AxisKey = flipAxes ? 'x' : 'y';
                const dim = getDimFromEncodeAxis(
                    encode,
                    dimensionNames,
                    metricAxis,
                );

                const valueIdx = getValueIdxFromEncode(encode, ctx, !!flipAxes);
                const rawVal = getRawVal(param, dim, valueIdx, ctx);

                const valueForFormat = unwrapValue(rawVal);
                if (valueForFormat === undefined || valueForFormat === null)
                    return '';


                const formattedValue =
                    typeof valueForFormat === 'number'
                        ? valueForFormat.toLocaleString()
                        : String(valueForFormat);

                const colorIndicator = formatColorIndicator(
                    extractColor(marker),
                );
                return formatCartesianTooltipRow(
                    colorIndicator,
                    seriesName || '',
                    formatTooltipValue(formattedValue),
                );
            })
            .join('');

        const divider = getTooltipDivider();

        return `${formatTooltipHeader(header)}${divider}${rowsHtml}`;
    };




const sortTooltipParams = (
    params: TooltipFormatterParams[],
    tooltipSort: TooltipSortBy | undefined,
    series: EChartsSeries[] | undefined,
    flipAxes: boolean | undefined,
    ctx: TooltipCtx,
): TooltipFormatterParams[] => {
    if (!tooltipSort || tooltipSort === TooltipSortByOptions.DEFAULT) {
        return params;
    }


    const getNumericValue = (param: TooltipFormatterParams): number => {
        const { value, seriesIndex, encode, dimensionNames } = param;
        const seriesOption =
            typeof seriesIndex === 'number' ? series?.[seriesIndex] : undefined;
        const effectiveEncode = encode ?? seriesOption?.encode ?? undefined;


        const metricAxis: AxisKey = flipAxes ? 'x' : 'y';
        const valueIdx = getValueIdxFromEncode(
            effectiveEncode,
            ctx,
            !!flipAxes,
        );


        if (Array.isArray(value)) {

            let idx: number;
            if (valueIdx !== undefined) {
                idx = valueIdx;
            } else {
                idx = flipAxes ? 0 : 1;
            }
            const numVal = toNumber(value[idx]);
            if (!Number.isNaN(numVal)) return numVal;
        }


        if (value && typeof value === 'object' && !Array.isArray(value)) {

            const dim =
                getDimFromEncodeAxis(
                    effectiveEncode,
                    dimensionNames,
                    metricAxis,
                ) ?? (dimensionNames?.[1] as string | undefined);

            if (dim) {
                const val = (value as Record<string, unknown>)[dim];
                const numVal = toNumber(val);
                if (!Number.isNaN(numVal)) return numVal;
            }


            for (const v of Object.values(value as Record<string, unknown>)) {
                const numVal = toNumber(v);
                if (!Number.isNaN(numVal)) return numVal;
            }
        }

        return 0;
    };

    const sorted = [...params];

    switch (tooltipSort) {
        case TooltipSortByOptions.ALPHABETICAL:
            sorted.sort((a, b) =>
                (a.seriesName || '').localeCompare(b.seriesName || ''),
            );
            break;
        case TooltipSortByOptions.VALUE_ASCENDING:
            sorted.sort((a, b) => getNumericValue(a) - getNumericValue(b));
            break;
        case TooltipSortByOptions.VALUE_DESCENDING:
            sorted.sort((a, b) => getNumericValue(b) - getNumericValue(a));
            break;
        default:
            break;
    }

    return sorted;
};

export const buildCartesianTooltipFormatter =
    ({
        itemsMap,
        stackValue,
        flipAxes,
        xFieldId,
        originalValues,
        series,
        hiddenSeriesPivotRefs,
        tooltipHtmlTemplate,
        tooltipSort,
        pivotValuesColumnsMap,
        parameters,
        rows,
        timezone,
        displayTimezone,
    }: {
        itemsMap?: ItemsMap;
        stackValue: string | boolean | undefined;
        flipAxes: boolean | undefined;
        xFieldId: string | undefined;
        originalValues?: Map<string, Map<string, number>> | undefined;
        series?: EChartsSeries[];

        hiddenSeriesPivotRefs?: PivotReference[];
        tooltipHtmlTemplate?: string;
        tooltipSort?: TooltipSortBy;
        pivotValuesColumnsMap?: Record<string, PivotValuesColumn>;
        parameters?: ParametersValuesMap;
        rows?: (ResultRow | Record<string, unknown>)[];
        timezone?: string;
        displayTimezone?: string;
    }): TooltipComponentFormatterCallback<
        TooltipFormatterParams | TooltipFormatterParams[]
    > =>
    (params) => {
        if (!Array.isArray(params) || !itemsMap) return '';

        const ctx = getTooltipCtx(params, stackValue, flipAxes);


        if (ctx.mode === 'stack100' && xFieldId && originalValues) {
            return createStack100TooltipFormatter(
                originalValues,
                (param) => {
                    const { encode, dimensionNames } = param;
                    if (!dimensionNames || !encode) return undefined;
                    if (flipAxes) return dimensionNames[1];
                    const yIndex = Array.isArray(encode.y)
                        ? encode.y[0]
                        : encode.y;
                    return typeof yIndex === 'number'
                        ? dimensionNames[yIndex]
                        : undefined;
                },
                xFieldId,
                itemsMap,
                undefined,
                timezone,
                displayTimezone,
                pivotValuesColumnsMap,
                parameters,
            )(params as TooltipParam[]);
        }

        const header = getHeader(
            params,
            itemsMap,
            xFieldId,
            timezone,
            displayTimezone,
        );

        const sortedParams = sortTooltipParams(
            params,
            tooltipSort,
            series,
            flipAxes,
            ctx,
        );


        const rowsHtml = sortedParams
            .map((param) => {
                const {
                    marker,
                    seriesName,
                    dimensionNames,
                    encode,
                    seriesIndex,
                } = param;

                const seriesOption =
                    typeof seriesIndex === 'number'
                        ? series?.[seriesIndex]
                        : undefined;
                const effectiveEncode =
                    encode ?? seriesOption?.encode ?? undefined;
                const yRefField =
                    seriesOption?.encode?.yRef?.field ?? undefined;

                const yFieldHash =
                    seriesOption?.encode?.yRef &&
                    typeof seriesOption.encode.yRef === 'object'
                        ? hashFieldReference(seriesOption.encode.yRef)
                        : undefined;

                const seriesDimensionNames = Array.isArray(
                    seriesOption?.dimensions,
                )
                    ? seriesOption?.dimensions.map(
                          (dimension: { name: string }) =>
                              typeof dimension === 'string'
                                  ? dimension
                                  : dimension?.name,
                      )
                    : undefined;
                const metricAxis: AxisKey = flipAxes ? 'x' : 'y';

                const encodeDim =
                    getDimFromEncodeAxis(
                        effectiveEncode,
                        dimensionNames,
                        metricAxis,
                    ) ??
                    getDimFromEncodeAxis(
                        effectiveEncode,
                        seriesDimensionNames,
                        metricAxis,
                    );

                const tooltipEncode = seriesOption?.encode?.tooltip;

                let tooltipDim: string | undefined;
                if (Array.isArray(tooltipEncode)) {
                    // eslint-disable-next-line prefer-destructuring
                    tooltipDim = tooltipEncode[0];
                } else if (typeof tooltipEncode === 'string') {
                    tooltipDim = tooltipEncode;
                }

                const pivotDim =
                    seriesOption?.pivotReference && pivotValuesColumnsMap
                        ? Object.values(pivotValuesColumnsMap).find(
                              (column) => {
                                  const reference = seriesOption.pivotReference;
                                  if (!reference) return false;
                                  if (column.referenceField !== reference.field)
                                      return false;
                                  if (
                                      column.pivotValues.length !==
                                      reference.pivotValues?.length
                                  )
                                      return false;
                                  return column.pivotValues.every(
                                      (pivotValue, index) =>
                                          pivotValue.value ===
                                          reference.pivotValues?.[index]?.value,
                                  );
                              },
                          )?.pivotColumnName
                        : undefined;


                const dim =
                    encodeDim ??
                    tooltipDim ??
                    pivotDim ??

                    (param?.dimensionNames?.[1] as string | undefined) ??
                    undefined;

                const valueIdx = getValueIdxFromEncode(
                    effectiveEncode,
                    ctx,
                    !!flipAxes,
                );
                const rawValueKeys = [
                    dim,
                    pivotDim,
                    tooltipDim,
                    yFieldHash,
                    yRefField,
                ].filter((k): k is string => !!k && typeof k === 'string');


                let rawVal = getRawVal(param, dim, valueIdx, ctx);

                const needsPivotFallback =
                    pivotDim &&
                    dim &&
                    pivotDim !== dim &&
                    typeof param?.value === 'object' &&
                    !Array.isArray(param?.value) &&
                    (param.value as Record<string, unknown>)[dim] === undefined;

                if (
                    needsPivotFallback ||
                    (pivotDim && pivotDim !== dim && rawVal === param?.value)
                ) {
                    rawVal = getRawVal(param, pivotDim, valueIdx, ctx);
                }

                if (
                    (rawVal === param?.value ||
                        (rawVal &&
                            typeof rawVal === 'object' &&
                            !Array.isArray(rawVal))) &&
                    rawValueKeys.length > 0
                ) {
                    for (const key of rawValueKeys) {
                        const candidate = getRawVal(param, key, valueIdx, ctx);
                        if (
                            candidate !== undefined &&
                            candidate !== null &&
                            candidate !== param?.value &&
                            !(
                                candidate === rawVal &&
                                typeof candidate === 'object'
                            )
                        ) {
                            rawVal = candidate;
                            break;
                        }
                        if (
                            param?.value &&
                            typeof param.value === 'object' &&
                            !Array.isArray(param.value) &&
                            param.value[key as keyof typeof param.value] !==
                                undefined
                        ) {
                            rawVal =
                                param.value[key as keyof typeof param.value];
                            break;
                        }
                        if (
                            param?.data &&
                            typeof param.data === 'object' &&
                            !Array.isArray(param.data) &&
                            param.data[key as keyof typeof param.data] !==
                                undefined
                        ) {
                            rawVal = param.data[key as keyof typeof param.data];
                            break;
                        }
                    }
                }

                const valueForFormat = unwrapValue(rawVal);
                if (valueForFormat === undefined || valueForFormat === null)
                    return '';

                const formatKey =
                    (typeof dim === 'string' &&
                        pivotValuesColumnsMap?.[dim]?.referenceField) ??
                    (pivotDim &&
                        pivotValuesColumnsMap?.[pivotDim]?.referenceField) ??
                    yRefField ??

                    seriesOption?.pivotReference?.field ??
                    dim ??
                    pivotDim ??
                    '';



                let effectiveFormatKey = formatKey as string;
                if (seriesOption?.periodOverPeriodMetadata?.baseFieldId) {
                    const { baseFieldId } =
                        seriesOption.periodOverPeriodMetadata;

                    if (itemsMap[baseFieldId]) {
                        effectiveFormatKey = baseFieldId;
                    }
                }

                const formattedValue = getFormattedValue(
                    valueForFormat,
                    effectiveFormatKey,
                    itemsMap,
                    undefined,
                    pivotValuesColumnsMap,
                    parameters,
                    timezone,
                    displayTimezone,
                );


                let displaySeriesName = seriesName || '';
                if (seriesOption?.periodOverPeriodMetadata) {
                    const { periodOffset, granularity } =
                        seriesOption.periodOverPeriodMetadata;

                    const currentDate = param.axisValue ?? param.name;
                    if (currentDate) {
                        const previousDateStr = computePreviousPeriodDate(
                            currentDate,
                            granularity,
                            periodOffset,
                        );
                        if (previousDateStr) {

                            const baseMetricName =
                                seriesOption.dimensions?.[1]?.displayName
                                    ?.replace(/\s*\(Previous.*\)$/, '')
                                    ?.trim() ||
                                (seriesName || '').replace(
                                    /\s*\(Previous.*\)$/,
                                    '',
                                );
                            displaySeriesName = `${baseMetricName} (${previousDateStr})`;
                        }
                    }
                }

                const colorIndicator = formatColorIndicator(
                    extractColor(marker),
                );
                return formatCartesianTooltipRow(
                    colorIndicator,
                    displaySeriesName,
                    formatTooltipValue(formattedValue),
                );
            })
            .join('');


        let tooltipHtml = tooltipHtmlTemplate ?? '';
        if (tooltipHtml) {
            tooltipHtml = sanitizeHtml(tooltipHtml);
            const firstParam = params[0];
            const firstValue = firstParam?.value;
            const fields = tooltipHtml.match(/\${(.*?)}/g);

            if (ctx.dataMode === 'tuple' && Array.isArray(firstValue)) {




                const xAxisIndex = ctx.flipAxes ? 1 : 0;
                const xAxisValue = firstValue[xAxisIndex];

                const matchingRows =
                    rows && xFieldId
                        ? rows.filter(
                              (row) =>
                                  extractCellValue(row[xFieldId]) ===
                                  xAxisValue,
                          )
                        : [];

                fields?.forEach((field) => {
                    const ref = field.slice(2, -1);
                    const dimensionIndex =
                        firstParam.dimensionNames?.indexOf(ref);

                    let val: unknown;
                    let formatKey = ref;
                    if (dimensionIndex !== undefined && dimensionIndex >= 0) {
                        val = unwrapValue(firstValue[dimensionIndex]);
                    } else {


                        const translatedKey = translatePivotRef(
                            ref,
                            pivotValuesColumnsMap,
                        );
                        const keysToTry = [ref];
                        if (translatedKey) keysToTry.push(translatedKey);



                        const pivotColumnFromSeries =
                            findPivotColumnFromSeriesRef(
                                ref,
                                params,
                                series,
                                pivotValuesColumnsMap,
                                hiddenSeriesPivotRefs,
                            );

                        if (pivotColumnFromSeries)
                            keysToTry.push(pivotColumnFromSeries);

                        for (const row of matchingRows) {
                            for (const key of keysToTry) {
                                const cellValue = extractCellValue(row[key]);
                                if (cellValue !== undefined) {
                                    val = cellValue;
                                    formatKey = key;
                                    break;
                                }
                            }
                            if (val !== undefined) break;
                        }
                    }

                    if (val !== undefined) {
                        const formatted = getFormattedValue(
                            val,
                            formatKey,
                            itemsMap,
                            undefined,
                            pivotValuesColumnsMap,
                            parameters,
                            timezone,
                            displayTimezone,
                        );
                        tooltipHtml = tooltipHtml.replace(field, formatted);
                    } else {
                        tooltipHtml = tooltipHtml.replace(field, '');
                    }
                });
            } else if (
                ctx.dataMode === 'dataset' &&
                firstValue &&
                typeof firstValue === 'object'
            ) {

                fields?.forEach((field) => {
                    const ref = field.slice(2, -1);
                    let val = unwrapValue(
                        firstValue[ref as keyof typeof firstValue],
                    );
                    let formatKey = ref;

                    if (val === undefined) {
                        const translatedKey = translatePivotRef(
                            ref,
                            pivotValuesColumnsMap,
                        );
                        if (translatedKey) {
                            val = unwrapValue(
                                firstValue[
                                    translatedKey as keyof typeof firstValue
                                ],
                            );
                            if (val !== undefined) {
                                formatKey = translatedKey;
                            }
                        }
                    }


                    if (val === undefined) {
                        const pivotColumnFromSeries =
                            findPivotColumnFromSeriesRef(
                                ref,
                                params,
                                series,
                                pivotValuesColumnsMap,
                                hiddenSeriesPivotRefs,
                            );

                        if (pivotColumnFromSeries) {
                            val = unwrapValue(
                                firstValue[
                                    pivotColumnFromSeries as keyof typeof firstValue
                                ],
                            );
                            formatKey = pivotColumnFromSeries;
                        }
                    }

                    const formatted = getFormattedValue(
                        val,
                        formatKey,
                        itemsMap,
                        undefined,
                        pivotValuesColumnsMap,
                        parameters,
                        timezone,
                        displayTimezone,
                    );
                    tooltipHtml = tooltipHtml.replace(field, formatted);
                });
            } else {
                tooltipHtml = '';
            }
        }




        if (!rowsHtml && !tooltipHtml) return '';

        const divider = getTooltipDivider();
        const dimensionId = params[0]?.dimensionNames?.[0];

        if (dimensionId !== undefined) {
            const field = itemsMap[dimensionId];
            if (isTableCalculation(field)) {
                const headerText = formatItemValue(
                    field,
                    header,
                    false,
                    parameters,
                );
                return `${formatTooltipHeader(
                    headerText,
                )}${divider}${rowsHtml}`;
            }
            const hasFormat = isField(field)
                ? field.format !== undefined
                : false;
            if (hasFormat || isTimeBasedDimension(field)) {



                const firstParam = params[0];
                const data = firstParam?.data;
                const valueByDim =
                    data && typeof data === 'object' && !Array.isArray(data)
                        ? (data as Record<string, unknown>)[dimensionId]
                        : undefined;
                const rawHeaderValue = valueByDim ?? firstParam?.axisValue;

                const headerText =
                    rawHeaderValue !== undefined
                        ? getFormattedValue(
                              rawHeaderValue,
                              dimensionId,
                              itemsMap,
                              undefined,
                              pivotValuesColumnsMap,
                              parameters,
                              timezone,
                              displayTimezone,
                          )
                        : header;
                return `${formatTooltipHeader(
                    headerText,
                )}${divider}${tooltipHtml}${rowsHtml}`;
            }
        }

        return `${formatTooltipHeader(
            header,
        )}${divider}${tooltipHtml}${rowsHtml}`;
    };
