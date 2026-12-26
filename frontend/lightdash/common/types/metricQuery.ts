// @ts-nocheck
import { type AnyType } from './any';
import { type DateZoom } from './api/paginatedQuery';
import {
    BinType,
    isCustomBinDimension,
    isCustomDimension,
    isCustomSqlDimension,
    type CompactOrAlias,
    type CompiledCustomDimension,
    type CompiledDimension,
    type CompiledMetric,
    type CompiledTableCalculation,
    type CustomDimension,
    type CustomFormat,
    type Dimension,
    type FieldId,
    type Format,
    type Metric,
    type MetricType,
    type NumberSeparator,
    type TableCalculation,
} from './field';
import { type Filters, type MetricFilterRule } from './filter';
import { type TimeFrames } from './timeFrames';

export interface AdditionalMetric {

    label?: string;

    type: MetricType;

    description?: string;

    sql: string;

    hidden?: boolean;


    round?: number;


    compact?: CompactOrAlias;

    format?: Format | string;

    separator?: NumberSeparator;

    table: string;

    name: string;

    index?: number;

    filters?: MetricFilterRule[];

    baseDimensionName?: string;

    baseMetricName?: string;

    uuid?: string | null;

    percentile?: number;
    distinctKeys?: string[];

    formatOptions?: CustomFormat;




    generationType?: 'periodOverPeriod';



    baseMetricId?: FieldId;



    timeDimensionId?: FieldId;



    granularity?: TimeFrames;



    periodOffset?: number;
}

export const isAdditionalMetric = (value: AnyType): value is AdditionalMetric =>
    value?.table &&
    value?.name &&
    !value?.fieldType &&
    !isCustomDimension(value);

export interface PeriodOverPeriodAdditionalMetric extends AdditionalMetric {
    generationType: 'periodOverPeriod';




    baseMetricId: FieldId;



    timeDimensionId: FieldId;



    granularity: TimeFrames;



    periodOffset: number;
}

type PeriodOverPeriodGeneratedMetricMetadata = {
    generationType: 'periodOverPeriod';
    baseMetricId: FieldId;
    timeDimensionId: FieldId;
    granularity: TimeFrames;
    periodOffset: number;
};








export const hasPeriodOverPeriodGeneratedMetricMetadata = (
    value: AnyType,
): value is PeriodOverPeriodGeneratedMetricMetadata => {
    if (!value || typeof value !== 'object') return false;
    if (
        !('generationType' in value) ||
        !('baseMetricId' in value) ||
        !('timeDimensionId' in value) ||
        !('granularity' in value) ||
        !('periodOffset' in value)
    )
        return false;

    const record = value as Record<string, unknown>;
    return (
        record.generationType === 'periodOverPeriod' &&
        typeof record.baseMetricId === 'string' &&
        typeof record.timeDimensionId === 'string' &&
        typeof record.granularity === 'string' &&
        typeof record.periodOffset === 'number'
    );
};

export const isPeriodOverPeriodAdditionalMetric = (
    value: AnyType,
): value is PeriodOverPeriodAdditionalMetric =>
    isAdditionalMetric(value) &&
    hasPeriodOverPeriodGeneratedMetricMetadata(value);

export const hasFormatOptions = (
    value: AnyType,
): value is { formatOptions: CustomFormat } => !!value.formatOptions;

export const getCustomMetricDimensionId = (metric: AdditionalMetric) =>
    `${metric.table}_${metric.baseDimensionName}`;

export type MetricOverrides = { [key: string]: Pick<Metric, 'formatOptions'> };

export type DimensionOverrides = {
    [key: string]: Pick<Dimension, 'formatOptions'>;
};


export type MetricQuery = {

    exploreName: string;

    dimensions: FieldId[];

    metrics: FieldId[];

    filters: Filters;

    sorts: SortField[];

    limit: number;

    tableCalculations: TableCalculation[];

    additionalMetrics?: AdditionalMetric[];

    customDimensions?: CustomDimension[];

    metricOverrides?: MetricOverrides;

    dimensionOverrides?: DimensionOverrides;

    timezone?: string;


    pivotDimensions?: FieldId[];
    metadata?: {
        hasADateDimension: Pick<CompiledDimension, 'label' | 'name' | 'table'>;
    };
};
export type CompiledMetricQuery = Omit<MetricQuery, 'customDimensions'> & {
    compiledTableCalculations: CompiledTableCalculation[];
    compiledAdditionalMetrics: CompiledMetric[];
    compiledCustomDimensions: CompiledCustomDimension[];
};




export type PivotSortAnchor = {
    reference: string;
    value: string | number | boolean | null;
};


export type SortField = {

    fieldId: string;

    descending: boolean;

    nullsFirst?: boolean;

    pivotValues?: PivotSortAnchor[];
};

type FilterGroupResponse =
    | {
          id: string;
          or: AnyType[];
      }
    | {
          id: string;
          and: AnyType[];
      };
export type FiltersResponse = {
    dimensions?: FilterGroupResponse;
    metrics?: FilterGroupResponse;
    tableCalculations?: FilterGroupResponse;
};
export type MetricQueryResponse = {
    exploreName: string;
    dimensions: FieldId[];
    metrics: FieldId[];
    filters: FiltersResponse;
    sorts: SortField[];
    limit: number;
    tableCalculations: TableCalculation[];
    additionalMetrics?: AdditionalMetric[];
    customDimensions?: CustomDimension[];
    metadata?: {
        hasADateDimension: Pick<CompiledDimension, 'label' | 'name' | 'table'>;
    };
};

export const countCustomDimensionsInMetricQuery = (
    metricQuery: MetricQuery,
) => ({
    numFixedWidthBinCustomDimensions:
        metricQuery.customDimensions?.filter(
            (dimension) =>
                isCustomBinDimension(dimension) &&
                dimension.binType === BinType.FIXED_NUMBER,
        ).length || 0,
    numFixedBinsBinCustomDimensions:
        metricQuery.customDimensions?.filter(
            (dimension) =>
                isCustomBinDimension(dimension) &&
                dimension.binType === BinType.FIXED_WIDTH,
        ).length || 0,
    numCustomRangeBinCustomDimensions:
        metricQuery.customDimensions?.filter(
            (dimension) =>
                isCustomBinDimension(dimension) &&
                dimension.binType === BinType.CUSTOM_RANGE,
        ).length || 0,
    numCustomGroupBinCustomDimensions:
        metricQuery.customDimensions?.filter(
            (dimension) =>
                isCustomBinDimension(dimension) &&
                dimension.binType === BinType.CUSTOM_GROUP,
        ).length || 0,
    numCustomSqlDimensions:
        metricQuery.customDimensions?.filter((dimension) =>
            isCustomSqlDimension(dimension),
        ).length || 0,
});

export const hasCustomBinDimension = (metricQuery: MetricQuery | undefined) =>
    metricQuery?.customDimensions &&
    metricQuery.customDimensions.some((dimension) =>
        isCustomBinDimension(dimension),
    );

export type MetricQueryRequest = {

    exploreName: string;
    dimensions: FieldId[];
    metrics: FieldId[];
    filters: {
        dimensions?: AnyType;
        metrics?: AnyType;
        tableCalculations?: AnyType;
    };
    sorts: SortField[];
    limit: number;
    tableCalculations: TableCalculation[];
    additionalMetrics?: AdditionalMetric[];
    csvLimit?: number;
    customDimensions?: CustomDimension[];
    dateZoom?: DateZoom;
    metadata?: MetricQuery['metadata'];
    timezone?: string;
    pivotDimensions?: FieldId[];
    metricOverrides?: MetricOverrides;
    dimensionOverrides?: DimensionOverrides;
};

export type QueryWarning = {
    message: string;
    fields?: string[];
    tables?: string[];
};
