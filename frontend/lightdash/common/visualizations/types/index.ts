// @ts-nocheck
import { type AnyType } from '../../types/any';
import {
    DimensionType,
    TableCalculationType,
    type CompactOrAlias,
} from '../../types/field';
import { type FilterOperator } from '../../types/filter';
import { type PivotSortAnchor } from '../../types/metricQuery';
import { type PivotConfiguration } from '../../types/pivot';
import { type RawResultRow } from '../../types/results';
import {
    ChartKind,
    type ComparisonFormatTypes,
    type PivotReference,
    type Series,
} from '../../types/savedCharts';
import { type CartesianChartDisplay } from '../CartesianChartDataModel';
import { type EChartsLabelPosition } from '../helpers/styles/valueLabelStyles';

export enum VizAggregationOptions {
    SUM = 'sum',
    COUNT = 'count',
    AVERAGE = 'avg',
    MIN = 'min',
    MAX = 'max',
    ANY = 'any',
}

export enum SortByDirection {
    ASC = 'ASC',
    DESC = 'DESC',
}

export const vizAggregationOptions = [
    VizAggregationOptions.SUM,
    VizAggregationOptions.COUNT,
    VizAggregationOptions.AVERAGE,
    VizAggregationOptions.MIN,
    VizAggregationOptions.MAX,
    VizAggregationOptions.ANY,
];

export const VIZ_DEFAULT_AGGREGATION = VizAggregationOptions.COUNT;




export type VizColumn = {
    reference: string;
    type?: DimensionType;
};

export enum VizIndexType {
    TIME = 'time',
    CATEGORY = 'category',
}

export enum AxisSide {
    LEFT,
    RIGHT,
}

export enum StackType {
    NONE = 'none',
    NORMAL = 'stack',
    PERCENT = 'stack100',
}

export function getColumnAxisType(dimensionType: DimensionType): VizIndexType {
    switch (dimensionType) {
        case DimensionType.DATE:
        case DimensionType.TIMESTAMP:
            return VizIndexType.TIME;
        case DimensionType.BOOLEAN:
        case DimensionType.NUMBER:
        case DimensionType.STRING:
        default:
            return VizIndexType.CATEGORY;
    }
}

export function getTableCalculationAxisType(
    tableCalculationType: TableCalculationType,
): VizIndexType {
    switch (tableCalculationType) {
        case TableCalculationType.DATE:
        case TableCalculationType.TIMESTAMP:
            return VizIndexType.TIME;
        default:
            return VizIndexType.CATEGORY;
    }
}

export type VizIndexLayoutOptions = {
    axisType: VizIndexType;
    dimensionType: DimensionType;
    aggregationOptions?: VizAggregationOptions[];
    reference: string;
};

export type VizValuesLayoutOptions = {
    reference: string;
    aggregation: VizAggregationOptions;
    aggregationOptions?: VizAggregationOptions[];
};


export type VizCustomMetricLayoutOptions = VizIndexLayoutOptions & {
    aggregation: VizAggregationOptions;
};

export type VizPivotLayoutOptions = {
    reference: string;
};

export type VizSortBy = {
    reference: string;
    direction: SortByDirection;
    nullsFirst?: boolean;

    pivotValues?: PivotSortAnchor[];
};

export type VizPieChartDisplay = {
    isDonut?: boolean;
};


export type VizBigNumberConditionalOperator =
    | FilterOperator.EQUALS
    | FilterOperator.NOT_EQUALS
    | FilterOperator.LESS_THAN
    | FilterOperator.LESS_THAN_OR_EQUAL
    | FilterOperator.GREATER_THAN
    | FilterOperator.GREATER_THAN_OR_EQUAL;

export type VizBigNumberConditionalRule = {
    operator: VizBigNumberConditionalOperator;
    value: number;

    color: string;
    darkColor?: string;
};

export type VizBigNumberDisplay = {

    label?: string;
    showLabel?: boolean;

    style?: CompactOrAlias;

    showComparison?: boolean;
    comparisonFormat?: ComparisonFormatTypes;
    comparisonLabel?: string;

    flipColors?: boolean;

    conditionalFormatting?: VizBigNumberConditionalRule[];
};

export type VizTableDisplay = {


};

export type PivotIndexColum = { reference: string; type: VizIndexType };

export type PivotValuesColumn = {
    referenceField: string;
    pivotColumnName: string;
    aggregation: VizAggregationOptions;
    pivotValues: {
        referenceField: string;
        value: unknown;
        formatted?: string;
    }[];
    columnIndex?: number;
};

export type PivotChartData = {
    queryUuid: string | undefined;
    fileUrl: string | undefined;
    results: RawResultRow[];
    indexColumn: PivotConfiguration['indexColumn'] | undefined;
    valuesColumns: PivotValuesColumn[];
    columns: VizColumn[];
    columnCount: number | undefined;
};







export type PivotChartLayout = {
    x:
        | {
              reference: string;
              type: VizIndexType;
          }
        | undefined;
    y: {
        reference: string;
        aggregation: VizAggregationOptions;
    }[];
    groupBy: { reference: string }[] | undefined;
    sortBy?: VizSortBy[];
    stack?: boolean | StackType;
};

export const isPivotChartLayout = (
    obj: PivotChartLayout | VizColumnsConfig | undefined,
): obj is PivotChartLayout => {
    if (typeof obj !== 'object' || obj === null) {
        return false;
    }




    if ('y' in obj && Array.isArray(obj.y)) {
        return true;
    }

    return false;
};

export type VizCartesianChartOptions = {
    indexLayoutOptions: VizIndexLayoutOptions[];
    valuesLayoutOptions: {
        preAggregated: VizValuesLayoutOptions[];
        customAggregations: VizCustomMetricLayoutOptions[];
    };
    pivotLayoutOptions: VizPivotLayoutOptions[];
};

export type VizPieChartOptions = {
    groupFieldOptions: VizIndexLayoutOptions[];
    metricFieldOptions: VizValuesLayoutOptions[];
    customMetricFieldOptions: VizCustomMetricLayoutOptions[];
};

export type VizBigNumberOptions = {
    metricFieldOptions: VizValuesLayoutOptions[];
    customMetricFieldOptions: VizCustomMetricLayoutOptions[];
};

export type VizColumnConfig = {
    visible: boolean;
    reference: string;
    label: string;
    frozen: boolean;
    order?: number;
    aggregation?: VizAggregationOptions;
    displayStyle?: 'text' | 'bar';
    barConfig?: {
        min?: number;
        max?: number;
        color?: string;
    };
};

export type VizColumnsConfig = { [key: string]: VizColumnConfig };

export type VizTableColumnsConfig = {
    columns: VizColumnsConfig;
};


export type VizTableOptions = {
    defaultColumnConfig: VizTableColumnsConfig['columns'] | undefined;
};

export type VizBaseConfig = {
    metadata: {
        version: number;
    };
    type: ChartKind;
};

export type VizCartesianChartConfig = VizBaseConfig & {
    type: ChartKind.VERTICAL_BAR | ChartKind.LINE;
    fieldConfig: PivotChartLayout | undefined;
    display: CartesianChartDisplay | undefined;
};

export type VizBarChartConfig = VizBaseConfig & {
    type: ChartKind.VERTICAL_BAR;
    fieldConfig: PivotChartLayout | undefined;
    display: CartesianChartDisplay | undefined;
};

export type VizLineChartConfig = VizBaseConfig & {
    type: ChartKind.LINE;
    fieldConfig: PivotChartLayout | undefined;
    display: CartesianChartDisplay | undefined;
};

export type VizPieChartConfig = VizBaseConfig & {
    type: ChartKind.PIE;
    fieldConfig: PivotChartLayout | undefined;
    display: VizPieChartDisplay | undefined;
};

export type VizBigNumberConfig = VizBaseConfig & {
    type: ChartKind.BIG_NUMBER;




    fieldConfig: PivotChartLayout | undefined;
    display: VizBigNumberDisplay | undefined;
};

export type VizTableConfig = VizBaseConfig & {
    type: ChartKind.TABLE;
    columns: VizTableColumnsConfig['columns'];
    display: VizTableDisplay | undefined;
};

export type AllVizChartConfig =
    | VizBarChartConfig
    | VizLineChartConfig
    | VizPieChartConfig
    | VizBigNumberConfig
    | VizTableConfig;

export const isVizBarChartConfig = (
    value: VizBaseConfig | undefined,
): value is VizBarChartConfig =>
    !!value && value.type === ChartKind.VERTICAL_BAR;

export const isVizLineChartConfig = (
    value: VizBaseConfig | undefined,
): value is VizLineChartConfig => !!value && value.type === ChartKind.LINE;

export const isVizCartesianChartConfig = (
    value: VizBaseConfig | undefined,
): value is VizCartesianChartConfig =>
    !!value &&
    (value.type === ChartKind.LINE || value.type === ChartKind.VERTICAL_BAR);

export const isVizPieChartConfig = (
    value: VizBaseConfig | undefined,
): value is VizPieChartConfig => !!value && value.type === ChartKind.PIE;

export const isVizTableConfig = (
    value: VizBaseConfig | undefined,
): value is VizTableConfig => !!value && value.type === ChartKind.TABLE;

export const isVizBigNumberConfig = (
    value: VizBaseConfig | undefined,
): value is VizBigNumberConfig =>
    !!value && value.type === ChartKind.BIG_NUMBER;

export type VizConfigErrors = {
    indexFieldError?: {
        reference: string;
    };
    metricFieldError?: {
        references: string[];
    };
    customMetricFieldError?: {
        references: string[];
    };
    groupByFieldError?: {
        references: string[];
    };
};


export type VizTableHeaderSortConfig = {
    [fieldName: string]: {
        direction: SortByDirection | undefined;
    };
};

export type EChartsSeries = {
    type: Series['type'];
    connectNulls?: boolean;
    stack?: string;
    stackLabel?: {
        show?: boolean;
    };
    name?: string;
    color?: string;
    yAxisIndex?: number;
    xAxisIndex?: number;
    encode?: {
        x: string;
        y: string;
        tooltip: string[];
        seriesName: string;
        yRef?: PivotReference;
        xRef?: PivotReference;
    };
    dimensions?: Array<{ name: string; displayName: string }>;
    emphasis?: {
        focus?: string;
    };
    areaStyle?: AnyType;
    pivotReference?: PivotReference;
    label?: {
        show?: boolean;
        color?: string;
        fontSize?: number;
        fontWeight?: string;
        position?: EChartsLabelPosition;
        formatter?: (param: { data: Record<string, unknown> }) => string;
        textBorderColor?: string;
        textBorderWidth?: number;
        showOverlappingLabels?: boolean;
    };
    labelLayout?:
        | {
              hideOverlap?: boolean;
          }
        | ((params: {
              rect: { x: number; y: number; width: number; height: number };
              labelRect: {
                  x: number;
                  y: number;
                  width: number;
                  height: number;
              };
          }) =>
              | {
                    x?: number;
                    y?: number;
                    fontSize?: number;
                    hideOverlap?: boolean;
                    labelLinePoints?: number[][];
                }
              | undefined);
    tooltip?: {
        show?: boolean;
        valueFormatter?: (value: unknown) => string;
    };
    data?: unknown[];
    showSymbol?: boolean;
    symbolSize?: number;
    markLine?: { z?: number; [key: string]: unknown };
    colorBy?: 'series' | 'data';
    itemStyle?: {
        borderRadius?: number | number[];
        color?:
            | string
            | ((params: {
                  dataIndex: number;
                  name: string;
                  data: Record<string, unknown>;
              }) => string);
        opacity?: number;
    };
    lineStyle?: {
        type?: 'solid' | 'dashed' | 'dotted';
        width?: number;
        color?: string;
        opacity?: number;
    };

    periodOverPeriodMetadata?: {
        siblingSeriesIndex: number;
        periodOffset: number;
        granularity: string;

        baseFieldId: string;
    };
    clip?: boolean;

    z?: number;
};













export type SqlRunnerEChartsSeries = Omit<
    EChartsSeries,
    | 'type'
    | 'connectNulls'
    | 'encode'
    | 'dimensions'
    | 'label'
    | 'tooltip'
    | 'pivotReference'
    | 'markLine'
> & {
    type: string;
    connectNulls?: boolean;
    encode?: {
        x: string | undefined;
        y: string;
    };
    dimensions?: [string | undefined, string];
    label?: {
        show?: boolean;
        fontSize?: number;
        fontWeight?: string;
        position?: string;
        formatter?: (params: AnyType) => string;
    };
    barCategoryGap?: string;
};
