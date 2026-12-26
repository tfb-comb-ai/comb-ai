// @ts-nocheck
import assertUnreachable from '../utils/assertUnreachable';
import { getItemType } from '../utils/item';
import {
    DimensionType,
    MetricType,
    TableCalculationType,
    type CustomFormat,
    type Item,
    type NumberSeparator,
} from './field';
import { type AdditionalMetric } from './metricQuery';
import { type TimeFrames } from './timeFrames';

export type ResultValue = {
    raw: unknown;
    formatted: string;
};

export const isResultValue = (
    value: unknown,
): value is { value: ResultValue } =>
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    typeof value.value === 'object' &&
    value.value !== null &&
    'raw' in value.value &&
    'formatted' in value.value;

export function convertItemTypeToDimensionType(
    item: Item | AdditionalMetric,
): DimensionType {
    const type = getItemType(item);
    switch (type) {
        case DimensionType.STRING:
        case MetricType.STRING:
        case TableCalculationType.STRING:
            return DimensionType.STRING;
        case DimensionType.NUMBER:
        case MetricType.NUMBER:
        case MetricType.PERCENTILE:
        case MetricType.MEDIAN:
        case MetricType.AVERAGE:
        case MetricType.COUNT:
        case MetricType.COUNT_DISTINCT:
        case MetricType.SUM:
        case MetricType.SUM_DISTINCT:
        case MetricType.AVERAGE_DISTINCT:
        case MetricType.MIN:
        case MetricType.MAX:
        case MetricType.PERCENT_OF_PREVIOUS:
        case MetricType.PERCENT_OF_TOTAL:
        case MetricType.RUNNING_TOTAL:
        case TableCalculationType.NUMBER:
            return DimensionType.NUMBER;
        case DimensionType.TIMESTAMP:
        case MetricType.TIMESTAMP:
        case TableCalculationType.TIMESTAMP:
            return DimensionType.TIMESTAMP;
        case DimensionType.DATE:
        case MetricType.DATE:
        case TableCalculationType.DATE:
            return DimensionType.DATE;
        case DimensionType.BOOLEAN:
        case MetricType.BOOLEAN:
        case TableCalculationType.BOOLEAN:
            return DimensionType.BOOLEAN;
        default: {
            return assertUnreachable(
                type,
                `No dimension type found for field type: ${type}`,
            );
        }
    }
}

export type ResultColumnProvenance = {

    fieldId: string;





    sourceQueryUuid?: string;
};


export type ResultNumericKind =
    | { kind: 'integer' }
    | { kind: 'decimal'; scale: number }
    | { kind: 'float' };

export type ResultColumn = {
    reference: string;
    type: DimensionType;

    numericKind?: ResultNumericKind;

    label?: string;





    format?: string;


    separator?: NumberSeparator;


    formatOptions?: CustomFormat;


    timeInterval?: TimeFrames;



    shiftsTimezone?: boolean;



    provenance?: ResultColumnProvenance;
};

export type ResultColumns = Record<string, ResultColumn>;

export type ResultRow = Record<string, { value: ResultValue }>;

type RawResultValue = unknown;

export type RawResultRow = Record<string, RawResultValue>;

export const isRawResultRow = (value: unknown): value is RawResultValue =>
    typeof value !== 'object' || value === null;
