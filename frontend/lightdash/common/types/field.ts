// @ts-nocheck
import words from 'lodash/words';
import type {
    AdditionalMetric,
    currencies,
    DefaultTimeDimension,
    LightdashProjectConfig,
} from '..';
import { type AnyType } from './any';
import { CompileError } from './errors';
import { type MetricFilterRule } from './filter';
import type { TimeFrames } from './timeFrames';

export enum Compact {
    AUTO = 'auto',
    THOUSANDS = 'thousands',
    MILLIONS = 'millions',
    BILLIONS = 'billions',
    TRILLIONS = 'trillions',
    // SHUZI-PATCH
    AUTO_ZH = 'autoZh',
    BAI = 'bai',
    QIAN = 'qian',
    WAN = 'wan',
    BAIWAN = 'baiwan',
    QIANWAN = 'qianwan',
    YI = 'yi',
    WANYI = 'wanyi',
    KILOBYTES = 'kilobytes',
    MEGABYTES = 'megabytes',
    GIGABYTES = 'gigabytes',
    TERABYTES = 'terabytes',
    PETABYTES = 'petabytes',
    KIBIBYTES = 'kibibytes',
    MEBIBYTES = 'mebibytes',
    GIBIBYTES = 'gibibytes',
    TEBIBYTES = 'tebibytes',
    PEBIBYTES = 'pebibytes',
}

const CompactAlias = [
    'K',
    'thousand',
    'M',
    'million',
    'B',
    'billion',
    'T',
    'trillion',
    'KB',
    'kilobyte',
    'MB',
    'megabyte',
    'GB',
    'gigabyte',
    'TB',
    'terabyte',
    'PB',
    'petabyte',
    'KiB',
    'kibibyte',
    'MiB',
    'mebibyte',
    'GiB',
    'gibibyte',
    'TiB',
    'tebibyte',
    'PiB',
    'pebibyte',
] as const;

export enum NumberSeparator {
    DEFAULT = 'default',
    COMMA_PERIOD = 'commaPeriod',
    SPACE_PERIOD = 'spacePeriod',
    PERIOD_COMMA = 'periodComma',
    NO_SEPARATOR_PERIOD = 'noSeparatorPeriod',
    APOSTROPHE_PERIOD = 'apostrophePeriod',
}
type CompactConfig = {
    compact: Compact;
    alias: Array<(typeof CompactAlias)[number]>;
    orderOfMagnitude: number;
    convertFn: (value: number) => number;
    label: string;
    suffix: string;
};

export type CompactOrAlias = Compact | (typeof CompactAlias)[number];

export const CompactConfigMap: Record<Compact, CompactConfig> = {
    [Compact.AUTO]: {
        compact: Compact.AUTO,
        alias: [],
        orderOfMagnitude: 0,
        convertFn: (value: number) => value,
        label: 'Auto (K, M, B, T)',
        suffix: '',
    },
    [Compact.THOUSANDS]: {
        compact: Compact.THOUSANDS,
        alias: ['K', 'thousand'],
        orderOfMagnitude: 3,
        convertFn: (value: number) => value / 1000,
        label: 'thousands (K)',
        suffix: 'K',
    },
    [Compact.MILLIONS]: {
        compact: Compact.MILLIONS,
        alias: ['M', 'million'],
        orderOfMagnitude: 6,
        convertFn: (value: number) => value / 1000000,
        label: 'millions (M)',
        suffix: 'M',
    },
    [Compact.BILLIONS]: {
        compact: Compact.BILLIONS,
        alias: ['B', 'billion'],
        orderOfMagnitude: 9,
        convertFn: (value: number) => value / 1000000000,
        label: 'billions (B)',
        suffix: 'B',
    },
    [Compact.TRILLIONS]: {
        compact: Compact.TRILLIONS,
        alias: ['T', 'trillion'],
        orderOfMagnitude: 12,
        convertFn: (value: number) => value / 1000000000000,
        label: 'trillions (T)',
        suffix: 'T',
    },
    // SHUZI-PATCH

    [Compact.AUTO_ZH]: {
        compact: Compact.AUTO_ZH,
        alias: [],
        orderOfMagnitude: 0,
        convertFn: (value: number) => value,
        label: 'Auto (百, 千, 万, 百万, 亿)',
        suffix: '',
    },
    [Compact.BAI]: {
        compact: Compact.BAI,
        alias: [],
        orderOfMagnitude: 2,
        convertFn: (value: number) => value / 100,
        label: '百 (10²)',
        suffix: '百',
    },
    [Compact.QIAN]: {
        compact: Compact.QIAN,
        alias: [],
        orderOfMagnitude: 3,
        convertFn: (value: number) => value / 1000,
        label: '千 (10³)',
        suffix: '千',
    },
    [Compact.WAN]: {
        compact: Compact.WAN,
        alias: [],
        orderOfMagnitude: 4,
        convertFn: (value: number) => value / 10000,
        label: '万 (10⁴)',
        suffix: '万',
    },
    [Compact.BAIWAN]: {
        compact: Compact.BAIWAN,
        alias: [],
        orderOfMagnitude: 6,
        convertFn: (value: number) => value / 1000000,
        label: '百万 (10⁶)',
        suffix: '百万',
    },
    [Compact.QIANWAN]: {
        compact: Compact.QIANWAN,
        alias: [],
        orderOfMagnitude: 7,
        convertFn: (value: number) => value / 10000000,
        label: '千万 (10⁷)',
        suffix: '千万',
    },
    [Compact.YI]: {
        compact: Compact.YI,
        alias: [],
        orderOfMagnitude: 8,
        convertFn: (value: number) => value / 100000000,
        label: '亿 (10⁸)',
        suffix: '亿',
    },
    [Compact.WANYI]: {
        compact: Compact.WANYI,
        alias: [],
        orderOfMagnitude: 12,
        convertFn: (value: number) => value / 1000000000000,
        label: '万亿 (10¹²)',
        suffix: '万亿',
    },
    [Compact.KILOBYTES]: {
        compact: Compact.KILOBYTES,
        alias: ['KB', 'kilobyte'],
        orderOfMagnitude: 3,
        convertFn: (value: number) => value / 1000,
        label: 'kilobytes (KB)',
        suffix: 'KB',
    },
    [Compact.MEGABYTES]: {
        compact: Compact.MEGABYTES,
        alias: ['MB', 'megabyte'],
        orderOfMagnitude: 6,
        convertFn: (value: number) => value / 1000000,
        label: 'megabytes (MB)',
        suffix: 'MB',
    },
    [Compact.GIGABYTES]: {
        compact: Compact.GIGABYTES,
        alias: ['GB', 'gigabyte'],
        orderOfMagnitude: 9,
        convertFn: (value: number) => value / 1000000000,
        label: 'gigabytes (GB)',
        suffix: 'GB',
    },
    [Compact.TERABYTES]: {
        compact: Compact.TERABYTES,
        alias: ['TB', 'terabyte'],
        orderOfMagnitude: 12,
        convertFn: (value: number) => value / 1000000000000,
        label: 'terabytes (TB)',
        suffix: 'TB',
    },
    [Compact.PETABYTES]: {
        compact: Compact.PETABYTES,
        alias: ['PB', 'petabyte'],
        orderOfMagnitude: 15,
        convertFn: (value: number) => value / 1000000000000000,
        label: 'petabytes (PB)',
        suffix: 'PB',
    },
    [Compact.KIBIBYTES]: {
        compact: Compact.KIBIBYTES,
        alias: ['KiB', 'kibibyte'],
        orderOfMagnitude: -1,
        convertFn: (value: number) => value / 1024,
        label: 'kibibytes (KiB)',
        suffix: 'KiB',
    },
    [Compact.MEBIBYTES]: {
        compact: Compact.MEBIBYTES,
        alias: ['MiB', 'mebibyte'],
        orderOfMagnitude: -1,
        convertFn: (value: number) => value / 1048576,
        label: 'mebibytes (MiB)',
        suffix: 'MiB',
    },
    [Compact.GIBIBYTES]: {
        compact: Compact.GIBIBYTES,
        alias: ['GiB', 'gibibyte'],
        orderOfMagnitude: -1,
        convertFn: (value: number) => value / 1073741824,
        label: 'gibibytes (GiB)',
        suffix: 'GiB',
    },
    [Compact.TEBIBYTES]: {
        compact: Compact.TEBIBYTES,
        alias: ['TiB', 'tebibyte'],
        orderOfMagnitude: -1,
        convertFn: (value: number) => value / 1099511627776,
        label: 'tebibytes (TiB)',
        suffix: 'TiB',
    },
    [Compact.PEBIBYTES]: {
        compact: Compact.PEBIBYTES,
        alias: ['PiB', 'pebibyte'],
        orderOfMagnitude: -1,
        convertFn: (value: number) => value / 1125899906842624,
        label: 'pebibytes (PiB)',
        suffix: 'PiB',
    },
};

export function findCompactConfig(
    compactOrAlias: CompactOrAlias,
): CompactConfig | undefined {
    return Object.values(CompactConfigMap).find(
        ({ compact, alias }) =>
            compact === compactOrAlias ||
            alias.includes(compactOrAlias as AnyType),
    );
}

export enum BinType {
    FIXED_NUMBER = 'fixed_number',
    FIXED_WIDTH = 'fixed_width',
    CUSTOM_RANGE = 'custom_range',
    CUSTOM_GROUP = 'custom_group',
}

export type BinRange = {

    from: number | undefined;

    to: number | undefined;
};

export enum GroupValueMatchType {
    EXACT = 'exact',
    STARTS_WITH = 'startsWith',
    ENDS_WITH = 'endsWith',
    INCLUDES = 'includes',
}

export type GroupValueRule = {
    matchType: GroupValueMatchType;
    value: string;
};

export type BinGroup = {

    name: string;

    values: GroupValueRule[];
};

export enum CustomDimensionType {
    BIN = 'bin',
    SQL = 'sql',
}

export interface BaseCustomDimension {

    id: string;

    name: string;

    table: string;

    type: CustomDimensionType;
}

interface BaseCustomBinDimension extends BaseCustomDimension {
    type: CustomDimensionType.BIN;

    dimensionId: FieldId;
}

export interface FixedNumberBinDimension extends BaseCustomBinDimension {
    binType: BinType.FIXED_NUMBER;
    binNumber: number;
}

export interface FixedWidthBinDimension extends BaseCustomBinDimension {
    binType: BinType.FIXED_WIDTH;
    binWidth: number;
}

export interface CustomRangeBinDimension extends BaseCustomBinDimension {
    binType: BinType.CUSTOM_RANGE;
    customRange: BinRange[];
}

export interface CustomGroupBinDimension extends BaseCustomBinDimension {
    binType: BinType.CUSTOM_GROUP;
    customGroups: BinGroup[];
}

export type CustomBinDimension =
    | FixedNumberBinDimension
    | FixedWidthBinDimension
    | CustomRangeBinDimension
    | CustomGroupBinDimension;

export interface CustomSqlDimension extends BaseCustomDimension {
    type: CustomDimensionType.SQL;

    sql: string;

    dimensionType: DimensionType;
}

export type CustomDimension = CustomBinDimension | CustomSqlDimension;

export const isCustomDimension = (value: AnyType): value is CustomDimension =>
    value !== undefined &&
    Object.values(CustomDimensionType).includes(value.type);

export const isCustomBinDimension = (
    value: AnyType,
): value is CustomBinDimension =>
    value !== undefined &&
    isCustomDimension(value) &&
    value.type === CustomDimensionType.BIN;

export const isCustomSqlDimension = (
    value: AnyType,
): value is CustomSqlDimension =>
    value !== undefined &&
    isCustomDimension(value) &&
    value.type === CustomDimensionType.SQL;

export type CompiledCustomSqlDimension = CustomSqlDimension & {
    compiledSql: string;
    tablesReferences: Array<string>;
    parameterReferences?: string[];
};

export type CompiledCustomDimension =
    | CustomBinDimension
    | CompiledCustomSqlDimension;

export const isCompiledCustomSqlDimension = (
    value: AnyType,
): value is CompiledCustomSqlDimension =>
    isCustomSqlDimension(value) && 'compiledSql' in value;

export type ItemsMap = Record<
    string,
    Field | TableCalculation | CustomDimension | Metric
>;
export type Item = ItemsMap[string];

export interface CustomFormat {

    type: CustomFormatType;

    round?: number | undefined;

    separator?: NumberSeparator;

    currency?: (typeof currencies)[number] | undefined;

    compact?: CompactOrAlias | undefined;

    prefix?: string | undefined;

    suffix?: string | undefined;

    timeInterval?: TimeFrames;

    custom?: string | undefined;
}

export enum CustomFormatType {
    DEFAULT = 'default',
    PERCENT = 'percent',
    CURRENCY = 'currency',
    NUMBER = 'number',
    ID = 'id',
    DATE = 'date',
    TIMESTAMP = 'timestamp',
    BYTES_SI = 'bytes_si',
    BYTES_IEC = 'bytes_iec',
    CUSTOM = 'custom',
}

export enum TableCalculationType {
    NUMBER = 'number',
    STRING = 'string',
    DATE = 'date',
    TIMESTAMP = 'timestamp',
    BOOLEAN = 'boolean',
}

export enum WindowFunctionType {
    ROW_NUMBER = 'row_number',
    PERCENT_RANK = 'percent_rank',
    CUME_DIST = 'cume_dist',
    RANK = 'rank',
    SUM = 'sum',
    AVG = 'avg',
    COUNT = 'count',
    MIN = 'min',
    MAX = 'max',
}

export const nullaryWindowFunctions: WindowFunctionType[] = [
    WindowFunctionType.ROW_NUMBER,
    WindowFunctionType.PERCENT_RANK,
    WindowFunctionType.CUME_DIST,
    WindowFunctionType.RANK,
];

export const unaryWindowFunctions: WindowFunctionType[] = [
    WindowFunctionType.SUM,
    WindowFunctionType.AVG,
    WindowFunctionType.COUNT,
    WindowFunctionType.MIN,
    WindowFunctionType.MAX,
];

export enum FrameType {
    ROWS = 'rows',
    RANGE = 'range',
}

export enum FrameBoundaryType {
    UNBOUNDED_PRECEDING = 'unbounded_preceding',
    PRECEDING = 'preceding',
    CURRENT_ROW = 'current_row',
    FOLLOWING = 'following',
    UNBOUNDED_FOLLOWING = 'unbounded_following',
}

export type FrameBoundary = {

    type: FrameBoundaryType;

    offset?: number;
};

export type FrameClause = {

    frameType: FrameType;

    start?: FrameBoundary;

    end: FrameBoundary;
};

export enum TableCalculationTemplateType {
    PERCENT_CHANGE_FROM_PREVIOUS = 'percent_change_from_previous',
    PERCENT_OF_PREVIOUS_VALUE = 'percent_of_previous_value',
    PERCENT_OF_COLUMN_TOTAL = 'percent_of_column_total',
    RANK_IN_COLUMN = 'rank_in_column',
    RUNNING_TOTAL = 'running_total',
    WINDOW_FUNCTION = 'window_function',
}

export type TableCalculationTemplate =
    | {

          type: TableCalculationTemplateType.PERCENT_CHANGE_FROM_PREVIOUS;

          fieldId: string;

          orderBy: {
              fieldId: string;
              order: 'asc' | 'desc' | null;
          }[];
          partitionBy?: string[];
      }
    | {

          type: TableCalculationTemplateType.PERCENT_OF_PREVIOUS_VALUE;

          fieldId: string;

          orderBy: {
              fieldId: string;
              order: 'asc' | 'desc' | null;
          }[];
          partitionBy?: string[];
      }
    | {

          type: TableCalculationTemplateType.PERCENT_OF_COLUMN_TOTAL;

          fieldId: string;

          partitionBy?: string[];
      }
    | {

          type: TableCalculationTemplateType.RANK_IN_COLUMN;

          fieldId: string;
      }
    | {

          type: TableCalculationTemplateType.RUNNING_TOTAL;

          fieldId: string;



          orderBy?: {
              fieldId: string;
              order: 'asc' | 'desc' | null;
          }[];
      }
    | {

          type: TableCalculationTemplateType.WINDOW_FUNCTION;

          windowFunction: WindowFunctionType;

          fieldId: string | null;

          orderBy: {
              fieldId: string;
              order: 'asc' | 'desc' | null;
          }[];

          partitionBy: string[];

          frame?: FrameClause;
      };

export enum TableCalculationTotalMode {

    FORMULA = 'formula',

    SUM_OF_ROWS = 'sum_of_rows',

    NONE = 'none',
}

export type TableCalculationBase = {

    index?: number;

    name: string;

    displayName: string;

    format?: CustomFormat;

    type?: TableCalculationType;

    totalMode?: TableCalculationTotalMode;
};

export type SqlTableCalculation = TableCalculationBase & {

    sql: string;
};

export type TemplateTableCalculation = TableCalculationBase & {

    template: TableCalculationTemplate;
};

export type FormulaTableCalculation = TableCalculationBase & {

    formula: string;
};

export type TableCalculation =
    | SqlTableCalculation
    | TemplateTableCalculation
    | FormulaTableCalculation;

export type TableCalculationMetadata = {
    oldName: string;
    name: string;
};

export enum FieldType {
    METRIC = 'metric',
    DIMENSION = 'dimension',
}



export const isTableCalculation = (
    item: ItemsMap[string] | AdditionalMetric | Pick<Field, 'table' | 'name'>,
): item is TableCalculation =>
    item
        ? !isCustomDimension(item) &&
          (!!('sql' in item && item.sql) ||
              !!('template' in item && item.template) ||
              !!('formula' in item && item.formula)) &&
          !('description' in item) &&
          !('tableName' in item) &&
          'displayName' in item
        : false;

export const isSqlTableCalculation = (
    calc: TableCalculation,
): calc is SqlTableCalculation =>
    !!calc && 'sql' in calc && !!calc.sql && calc.sql.length > 0;

export const isTemplateTableCalculation = (
    calc: TableCalculation,
): calc is TemplateTableCalculation =>
    !!calc && 'template' in calc && !!calc.template;

export const isFormulaTableCalculation = (
    calc: TableCalculation,
): calc is FormulaTableCalculation =>
    !!calc && 'formula' in calc && !!calc.formula && calc.formula.length > 0;

export type CompiledTableCalculation = TableCalculation & {
    compiledSql: string;
    dependsOn: string[];
};

export type FieldUrl = {
    url: string;
    label: string;
};


export interface Field {
    fieldType: FieldType;
    type: string;
    name: string;
    label: string;
    table: string;
    tableLabel: string;
    sql: string;
    description?: string;
    source?: Source | undefined;
    hidden: boolean;

    compact?: CompactOrAlias;

    round?: number;
    format?: Format | string;





    separator?: NumberSeparator;



    groupLabel?: string;
    groups?: string[];
    urls?: FieldUrl[];
    index?: number;
    tags?: string[];
    parameterReferences?: string[];
}

export const isField = (field: AnyType): field is Field =>
    field ? !!field.fieldType : false;


export type FieldId = string;

export const convertFieldRefToFieldId = (
    fieldRef: string,
    fallbackTableName?: string,
) => {
    const parts = fieldRef.split('.');
    if (parts.length !== 2) {
        if (fallbackTableName) {
            return `${fallbackTableName}_${fieldRef}`;
        }
        throw new CompileError(
            `Table calculation contains an invalid reference: ${fieldRef}. References must be of the format "table.field"`,
            {},
        );
    }
    const [tableName, fieldName] = parts;

    return `${tableName}_${fieldName}`;
};

export type Source = {
    path: string;
    range: {
        start: SourcePosition;
        end: SourcePosition;
    };
    highlight?: {
        start: SourcePosition;
        end: SourcePosition;
    };
    content: string;
};
type SourcePosition = {
    line: number;
    character: number;
};

export enum DimensionType {
    STRING = 'string',
    NUMBER = 'number',
    TIMESTAMP = 'timestamp',
    DATE = 'date',
    BOOLEAN = 'boolean',
}





export type TimestampDomain = 'aware' | 'naive';

export const isTimestampDomain = (value: unknown): value is TimestampDomain =>
    value === 'aware' || value === 'naive';

export type FilterAutocompleteValue = {
    value: string;
    label?: string;
};

export type FilterAutocompleteConfig = {
    values?: FilterAutocompleteValue[];
    fetchFromWarehouse: boolean;
    labelDimension?: string;
    optionsFromDimension?: {
        model: string;
        dimension: string;
        labelDimension?: string;
    };
};





export const getFilterAutocompleteLabelDimension = (
    filterAutocomplete: FilterAutocompleteConfig | undefined,
): string | undefined =>
    filterAutocomplete?.optionsFromDimension
        ? filterAutocomplete.optionsFromDimension.labelDimension
        : filterAutocomplete?.labelDimension;





export const isFilterAutocompleteManualOnly = (
    filterAutocomplete: FilterAutocompleteConfig | undefined,
): boolean =>
    filterAutocomplete !== undefined &&
    !filterAutocomplete.fetchFromWarehouse &&
    (filterAutocomplete.values?.length ?? 0) === 0;







export const shouldUseStaticFilterAutocomplete = (
    filterAutocomplete: FilterAutocompleteConfig | undefined,
    search: string,
): boolean => {
    if (!filterAutocomplete) return false;
    const hasValues = (filterAutocomplete.values?.length ?? 0) > 0;
    return (
        !filterAutocomplete.fetchFromWarehouse ||
        (hasValues && search.trim().length === 0)
    );
};

export const searchFilterAutocompleteValues = (
    values: FilterAutocompleteValue[],
    search: string,
): FilterAutocompleteValue[] => {
    const normalizedSearch = search.trim().toLowerCase();
    const matched =
        normalizedSearch.length === 0
            ? values
            : values.filter(
                  ({ value, label }) =>
                      value.toLowerCase().includes(normalizedSearch) ||
                      (label?.toLowerCase().includes(normalizedSearch) ??
                          false),
              );
    const seen = new Set<string>();
    return matched
        .filter(({ value }) => {
            if (seen.has(value)) return false;
            seen.add(value);
            return true;
        })
        .sort((a, b) => a.value.localeCompare(b.value));
};

export const filterStaticFilterAutocompleteValues = (
    values: FilterAutocompleteValue[],
    search: string,
): string[] =>
    searchFilterAutocompleteValues(values, search).map(({ value }) => value);

export interface Dimension extends Field {
    fieldType: FieldType.DIMENSION;
    type: DimensionType;



    group?: string;
    requiredAttributes?: Record<string, string | string[]>;
    anyAttributes?: Record<string, string | string[]>;
    timeInterval?: TimeFrames;



    timeIntervalLabel?: string;
    timeIntervalBaseDimensionName?: string;
    timeIntervalBaseDimensionType?: DimensionType;
    customTimeInterval?: string;
    isAdditionalDimension?: boolean;
    skipTimezoneConversion?: boolean;
    timestampDomain?: TimestampDomain;
    colors?: Record<string, string>;
    isIntervalBase?: boolean;
    aiHint?: string | string[];
    formatOptions?: CustomFormat;
    caseSensitive?: boolean;
    image?: {
        url: string;
        width?: number;
        height?: number;
        fit?: string;
    };
    richText?: string;
    filterAutocomplete?: FilterAutocompleteConfig;
    spotlight?: {
        filterBy?: boolean;
        segmentBy?: boolean;
    };
}





export type FieldCompilationError = {
    message: string;
};

type CompiledProperties = {
    compiledSql: string;
    tablesReferences: Array<string> | undefined;
    tablesRequiredAttributes?: Record<
        string,
        Record<string, string | string[]>
    >;
    tablesAnyAttributes?: Record<string, Record<string, string | string[]>>;




    compilationError?: FieldCompilationError;
    compiledValueSql?: string;
    compiledDistinctKeys?: string[];




    compiledRelativeDateFilters?: CompiledMetricRelativeDateFilter[];





    compiledTimestampFilters?: CompiledMetricTimestampFilter[];
};

export type CompiledMetricRelativeDateFilter = {
    id: string;
    fieldId: string;
    compiledSql: string;
};

export type CompiledMetricTimestampFilter = CompiledMetricRelativeDateFilter;
export type CompiledDimension = Dimension & CompiledProperties;
export type CompiledMetric = Metric & CompiledProperties;




export const hasFieldCompilationError = (
    field: CompiledDimension | CompiledMetric,
): boolean => field.compilationError !== undefined;

export type CompiledField = CompiledDimension | CompiledMetric;

export const isDimension = (
    field: ItemsMap[string] | AdditionalMetric | undefined,
): field is Dimension =>
    isField(field) && field.fieldType === FieldType.DIMENSION;

export const isCompiledDimension = (
    field: ItemsMap[string] | AdditionalMetric | undefined,
): field is CompiledDimension => isDimension(field) && 'compiledSql' in field;

export const isTimeBasedDimension = (
    item: ItemsMap[string] | AdditionalMetric | undefined,
): item is Dimension =>
    isDimension(item) &&
    (item.type === DimensionType.DATE || item.type === DimensionType.TIMESTAMP);

export interface FilterableDimension extends Dimension {
    type:
        | DimensionType.STRING
        | DimensionType.NUMBER
        | DimensionType.DATE
        | DimensionType.TIMESTAMP
        | DimensionType.BOOLEAN;
}

export type FieldRef = string;
export const getFieldRef = (field: Pick<Field, 'table' | 'name'>): FieldRef =>
    `${field.table}.${field.name}`;

export const getFieldLabel = (field: Field): string =>
    `${field.tableLabel} ${field.label}`;

export enum MetricType {
    PERCENTILE = 'percentile',
    AVERAGE = 'average',
    COUNT = 'count',
    COUNT_DISTINCT = 'count_distinct',
    SUM = 'sum',
    SUM_DISTINCT = 'sum_distinct',
    AVERAGE_DISTINCT = 'average_distinct',
    MIN = 'min',
    MAX = 'max',
    PERCENT_OF_PREVIOUS = 'percent_of_previous',
    PERCENT_OF_TOTAL = 'percent_of_total',
    RUNNING_TOTAL = 'running_total',
    NUMBER = 'number',
    MEDIAN = 'median',
    STRING = 'string',
    DATE = 'date',
    TIMESTAMP = 'timestamp',
    BOOLEAN = 'boolean',
}

export enum Format {
    KM = 'km',
    MI = 'mi',
    SI = 'si',
    USD = 'usd',
    GBP = 'gbp',
    EUR = 'eur',
    JPY = 'jpy',
    DKK = 'dkk',
    ID = 'id',
    PERCENT = 'percent',
}

export const isFormat = (value: string | undefined): value is Format =>
    !!value && Object.values(Format).includes(value as Format);

export const parseMetricType = (metricType: string): MetricType => {
    switch (metricType) {
        case 'percentile':
            return MetricType.PERCENTILE;
        case 'median':
            return MetricType.MEDIAN;
        case 'average':
            return MetricType.AVERAGE;
        case 'count':
            return MetricType.COUNT;
        case 'count_distinct':
            return MetricType.COUNT_DISTINCT;
        case 'sum':
            return MetricType.SUM;
        case 'sum_distinct':
            return MetricType.SUM_DISTINCT;
        case 'average_distinct':
            return MetricType.AVERAGE_DISTINCT;
        case 'min':
            return MetricType.MIN;
        case 'max':
            return MetricType.MAX;
        case 'number':
            return MetricType.NUMBER;
        case 'string':
            return MetricType.STRING;
        case 'date':
            return MetricType.DATE;
        case 'timestamp':
            return MetricType.TIMESTAMP;
        case 'boolean':
            return MetricType.BOOLEAN;
        case 'percent_of_previous':
            return MetricType.PERCENT_OF_PREVIOUS;
        case 'percent_of_total':
            return MetricType.PERCENT_OF_TOTAL;
        case 'running_total':
            return MetricType.RUNNING_TOTAL;
        default:
            throw new Error(
                `Cannot parse dbt metric with type '${metricType}'`,
            );
    }
};

const NonAggregateMetricTypes = [
    MetricType.STRING,
    MetricType.NUMBER,
    MetricType.DATE,
    MetricType.TIMESTAMP,
    MetricType.BOOLEAN,
];

export const PostCalculationMetricTypes = [
    MetricType.PERCENT_OF_PREVIOUS,
    MetricType.PERCENT_OF_TOTAL,
    MetricType.RUNNING_TOTAL,
];

export const isMetric = (
    field: ItemsMap[string] | AdditionalMetric | undefined,
): field is Metric =>
    field
        ? 'fieldType' in field && field.fieldType === FieldType.METRIC
        : false;

export const isNonAggregateMetric = (field: Field): boolean =>
    isMetric(field) && NonAggregateMetricTypes.includes(field.type);

export const AggregateMetricTypes = [
    MetricType.SUM,
    MetricType.COUNT,
    MetricType.COUNT_DISTINCT,
    MetricType.AVERAGE,
    MetricType.MIN,
    MetricType.MAX,
    MetricType.MEDIAN,
    MetricType.PERCENTILE,
] as const;

export const isAggregateMetricType = (type: MetricType): boolean =>
    (AggregateMetricTypes as readonly MetricType[]).includes(type);

export const isNonAggregateMetricType = (type: MetricType): boolean =>
    NonAggregateMetricTypes.includes(type);

export const isPostCalculationMetricType = (type: MetricType): boolean =>
    PostCalculationMetricTypes.includes(type);

export const isPostCalculationMetric = (field: Field): boolean =>
    isMetric(field) && isPostCalculationMetricType(field.type);

export const isCompiledMetric = (
    field: ItemsMap[string] | AdditionalMetric | undefined,
): field is CompiledMetric => isMetric(field) && 'compiledSql' in field;

export interface Metric extends Field {
    fieldType: FieldType.METRIC;
    type: MetricType;
    showUnderlyingValues?: string[];
    filters?: MetricFilterRule[];
    percentile?: number;
    distinctKeys?: string[];
    formatOptions?: CustomFormat;
    dimensionReference?: string;



    baseDimensionType?: DimensionType;
    baseDimensionTimeInterval?: TimeFrames;
    requiredAttributes?: Record<string, string | string[]>;
    anyAttributes?: Record<string, string | string[]>;
    defaultTimeDimension?: DefaultTimeDimension;
    spotlight?: {
        visibility: LightdashProjectConfig['spotlight']['default_visibility'];
        categories?: string[];
        filterBy?: string[];
        segmentBy?: string[];
        defaultSegment?: string;
        defaultFilter?: MetricFilterRule;
        owner?: string;
    };
    drivers?: string[];
    aiHint?: string | string[];
    richText?: string;
}





export const getMinMaxBaseDimensionMetadata = (
    metricType: MetricType,
    base: { type: DimensionType; timeInterval?: TimeFrames } | undefined,
): Pick<Metric, 'baseDimensionType' | 'baseDimensionTimeInterval'> => {
    const isMinMax =
        metricType === MetricType.MIN || metricType === MetricType.MAX;
    const isTemporalBase =
        base?.type === DimensionType.DATE ||
        base?.type === DimensionType.TIMESTAMP;
    if (!isMinMax || !base || !isTemporalBase) return {};
    return {
        baseDimensionType: base.type,
        baseDimensionTimeInterval: base.timeInterval,
    };
};

export const isFilterableDimension = (
    dimension: Dimension | undefined,
): dimension is FilterableDimension =>
    !!dimension &&
    [
        DimensionType.STRING,
        DimensionType.NUMBER,
        DimensionType.DATE,
        DimensionType.TIMESTAMP,
        DimensionType.BOOLEAN,
    ].includes(dimension.type);

export type DashboardFilterableField = FilterableDimension | Metric;


export type FilterableField =
    | TableCalculation
    | Metric
    | FilterableDimension
    | CustomSqlDimension;
export const isFilterableField = (
    field: Dimension | ItemsMap[string],
): field is FilterableField =>
    (isDimension(field) && isFilterableDimension(field)) ||
    isCustomSqlDimension(field) ||
    isMetric(field) ||
    isTableCalculation(field);

export type FilterableItem = FilterableField;
export const isFilterableItem = (
    item: ItemsMap[string] | TableCalculation,
): item is FilterableItem =>
    isDimension(item) ? isFilterableDimension(item) : true;

export const defaultSql = (columnName: string): string =>
    // eslint-disable-next-line no-useless-escape
    `\$\{TABLE\}.${columnName}`;
export const capitalize = (word: string): string =>
    word ? `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}` : '';

export const friendlyName = (text: string): string => {
    if (text === '') {
        return '';
    }








    const safePattern = /[A-Z][a-z]+|[a-z]+|[0-9]+[a-z]+|[0-9]+|[A-Z]+/g;
    const extractedWords = words(text, safePattern);

    if (extractedWords.length === 0) {
        return '';
    }



    const joined = extractedWords.join(' ').toLowerCase();
    return joined.charAt(0).toUpperCase() + joined.slice(1);
};

export const isSummable = (item: Item | undefined) => {
    if (!item) {
        return false;
    }

    if (isTableCalculation(item)) {
        return false;
    }
    if (isCustomDimension(item)) {
        return false;
    }
    const numericTypes: string[] = [MetricType.COUNT, MetricType.SUM];
    const isNumberDimension =
        isDimension(item) && item.type === DimensionType.NUMBER;
    const isNumbericType =
        numericTypes.includes(item.type) || isNumberDimension;
    const isPercent = item.format === 'percent';
    const isDatePart = isDimension(item) && item.timeInterval;
    return isNumbericType && !isPercent && !isDatePart;
};

const SIByteCompacts: Compact[] = [
    Compact.KILOBYTES,
    Compact.MEGABYTES,
    Compact.GIGABYTES,
    Compact.TERABYTES,
    Compact.PETABYTES,
];

export const IECByteCompacts: Compact[] = [
    Compact.KIBIBYTES,
    Compact.MEBIBYTES,
    Compact.GIBIBYTES,
    Compact.TEBIBYTES,
    Compact.PEBIBYTES,
];

// SHUZI-PATCH
export const ChineseCompacts = [
    Compact.BAI,
    Compact.QIAN,
    Compact.WAN,
    Compact.BAIWAN,
    Compact.QIANWAN,
    Compact.YI,
    Compact.WANYI,
];

export const isChineseCompact = (compact: CompactOrAlias | undefined): boolean =>
    compact === Compact.AUTO_ZH || ChineseCompacts.includes(compact as Compact);

export function getCompactOptionsForFormatType(
    type: CustomFormatType,
): Compact[] {
    if (type === CustomFormatType.BYTES_IEC) return IECByteCompacts;
    if (type === CustomFormatType.BYTES_SI) return SIByteCompacts;
    const numericCompacts = [
        Compact.THOUSANDS,
        Compact.MILLIONS,
        Compact.BILLIONS,
        Compact.TRILLIONS,
    ];

    if (
        type === CustomFormatType.NUMBER ||
        type === CustomFormatType.CURRENCY
    ) {
        return [
            Compact.AUTO,
            ...numericCompacts,
            Compact.AUTO_ZH, // SHUZI-PATCH
            ...ChineseCompacts, // SHUZI-PATCH
        ];
    }

    return numericCompacts;
}
