// @ts-nocheck
import assertUnreachable from '../utils/assertUnreachable';
import { getTotalFilterRules } from '../utils/filters';
import { getItemId } from '../utils/item';
import { SupportedDbtAdapter } from './dbt';
import {
    DimensionType,
    type CustomDimension,
    type FieldId,
    type ItemsMap,
    type TableCalculation,
    type TimestampDomain,
} from './field';
import { type Filters } from './filter';
import {
    type AdditionalMetric,
    type DimensionOverrides,
    type MetricOverrides,
    type MetricQuery,
    type SortField,
} from './metricQuery';
import { type ParametersValuesMap } from './parameters';
import { type PivotConfiguration } from './pivot';
import { type TimeFrames } from './timeFrames';




export enum MergeJoinType {

    FULL = 'full',

    LEFT = 'left',

    INNER = 'inner',
}






export type MergeQueryMetricSource = {

    id: string;
    metricQuery: MetricQuery;







    repeatValues?: boolean;
};








export type MergeQueryResultSource = {

    id: string;
    queryUuid: string;

    repeatValues?: boolean;
};

export type MergeQuerySource = MergeQueryMetricSource | MergeQueryResultSource;








export type MetricSourcedMergeQuery = {


    sources: MergeQueryMetricSource[];
    joinKey: MergeJoinKeyPart[];
    joinType: MergeJoinType;
    tableCalculations: MergeTableCalculation[];

    sorts?: SortField[];
    limit: number;
};

export const isMergeResultSource = (
    source: MergeQuerySource,
): source is MergeQueryResultSource => 'queryUuid' in source;

export const isMergeMetricSource = (
    source: MergeQuerySource,
): source is MergeQueryMetricSource => 'metricQuery' in source;

export const isMetricSourcedMergeQuery = (
    mergeQuery: MergeQuery,
): mergeQuery is MetricSourcedMergeQuery =>
    mergeQuery.sources.every(isMergeMetricSource);






export type MergeJoinKeyPart = {

    name: string;

    fieldIdBySourceId: Record<string, FieldId>;
};






export type MergeTableCalculation = {
    name: string;
    displayName: string;





    sql: string;

    formula?: string;
};


export const MAX_MERGE_TABLE_CALCULATION_FORMULA_LENGTH = 10_000;


export const mergeCalculationReferencePattern = /\$\{([a-zA-Z0-9_.-]+)\}/g;

export type MergeQuery = {
    sources: MergeQuerySource[];
    joinKey: MergeJoinKeyPart[];
    joinType: MergeJoinType;

    tableCalculations: MergeTableCalculation[];





    sorts?: SortField[];
    limit: number;
};





export type MergeQueryColumns = {

    joinKeyColumns: string[];

    valueColumnBySourceColumn: Record<string, Record<string, string>>;
};






export type MergeFieldMeta = {
    type: DimensionType;

    timeInterval: TimeFrames | null;

    timestampDomain?: TimestampDomain;
};


export type MergeFieldTypes = Record<
    MergeQuerySource['id'],
    Record<FieldId, MergeFieldMeta>
>;






const getTypeClass = (type: DimensionType): string => {
    switch (type) {
        case DimensionType.DATE:
        case DimensionType.TIMESTAMP:
            return 'temporal';
        case DimensionType.NUMBER:
            return 'number';
        case DimensionType.STRING:
            return 'string';
        case DimensionType.BOOLEAN:
            return 'boolean';
        default:
            return 'unknown';
    }
};









export type MergeQueryField = {

    column: string;

    label: string;

    kind: 'dimension' | 'metric';

    type: string;

    sourceId: string | null;

    sourceFieldId: string | null;
};

export enum MergeQueryErrorKind {
    TOO_FEW_SOURCES = 'too_few_sources',





    TOO_MANY_SOURCES = 'too_many_sources',
    DUPLICATE_SOURCE_ID = 'duplicate_source_id',





    RESERVED_SOURCE_ID = 'reserved_source_id',
    EMPTY_JOIN_KEY = 'empty_join_key',
    JOIN_KEY_COVERAGE = 'join_key_coverage',
    UNKNOWN_SOURCE_IN_JOIN_KEY = 'unknown_source_in_join_key',





    FAN_OUT = 'fan_out',




    JOIN_KEY_NOT_SELECTED = 'join_key_not_selected',





    JOIN_KEY_TYPE_MISMATCH = 'join_key_type_mismatch',





    JOIN_KEY_GRANULARITY_MISMATCH = 'join_key_granularity_mismatch',






    UNSUPPORTED_TABLE_CALCULATION = 'unsupported_table_calculation',

    DUPLICATE_CALCULATION_NAME = 'duplicate_calculation_name',

    UNRESOLVED_CALCULATION_REFERENCE = 'unresolved_calculation_reference',

    CALCULATION_FORMULA_TOO_LONG = 'calculation_formula_too_long',





    UNRESOLVED_COLUMN_TYPE = 'unresolved_column_type',





    MISSING_PARAMETERS = 'missing_parameters',





    RESULT_SOURCE_UNAVAILABLE = 'result_source_unavailable',
}

export type MergeQueryError = {
    kind: MergeQueryErrorKind;

    sourceId: string | null;
    fieldIds: FieldId[];
    message: string;
};

export const formatMergeQueryRefusal = (errors: MergeQueryError[]): string =>
    `This merge cannot be run: ${errors.map((error) => error.message).join(' ')}`;

const getJoinKeyFieldIdsForSource = (
    joinKey: MergeJoinKeyPart[],
    sourceId: string,
): FieldId[] =>
    joinKey.flatMap((part) => {
        const fieldId = part.fieldIdBySourceId[sourceId];
        return fieldId === undefined ? [] : [fieldId];
    });






export const getUnaccountedDimensions = (
    source: MergeQuerySource,
    joinKey: MergeJoinKeyPart[],
): FieldId[] => {


    if (isMergeResultSource(source)) return [];
    const accounted = new Set([
        ...getJoinKeyFieldIdsForSource(joinKey, source.id),
    ]);
    return source.metricQuery.dimensions.filter(
        (dimension) => !accounted.has(dimension),
    );
};






export const isFanOutAccepted = (
    sources: Pick<MergeQuerySource, 'id' | 'repeatValues'>[],
    sourceId: string,
): boolean =>
    sources.length > 1 &&
    sources.some(
        (source) => source.id === sourceId && source.repeatValues !== true,
    ) &&
    sources.every(
        (source) => source.id === sourceId || source.repeatValues === true,
    );










export const MERGE_TABLE_NAME = 'merge';






export const resolveMergeSorts = (
    sorts: SortField[] | undefined,
    mergedFieldIds: string[],
): SortField[] => {
    const known = new Set(mergedFieldIds);
    return (sorts ?? []).filter((sort) => known.has(sort.fieldId));
};









export const getWarehouseDefaultNullsFirst = (
    adapter: SupportedDbtAdapter,
    descending: boolean,
): boolean => {
    switch (adapter) {
        case SupportedDbtAdapter.POSTGRES:
        case SupportedDbtAdapter.REDSHIFT:
        case SupportedDbtAdapter.SNOWFLAKE:
        case SupportedDbtAdapter.TRINO:
        case SupportedDbtAdapter.ATHENA:
            return descending;
        case SupportedDbtAdapter.BIGQUERY:
        case SupportedDbtAdapter.DATABRICKS:
        case SupportedDbtAdapter.SPARK:
            return !descending;
        case SupportedDbtAdapter.DUCKDB:
        case SupportedDbtAdapter.CLICKHOUSE:
            return false;
        default:
            return assertUnreachable(adapter, `Unknown warehouse ${adapter}`);
    }
};


export const placeMergeSortNulls = (
    sorts: SortField[],
    adapter: SupportedDbtAdapter,
): SortField[] =>
    sorts.map((sort) => ({
        ...sort,
        nullsFirst:
            sort.nullsFirst ??
            getWarehouseDefaultNullsFirst(adapter, sort.descending),
    }));








export const toMergedSorts = ({
    sorts,
    primarySourceId,
    primaryMetricQuery,
    joinKey,
}: {
    sorts: SortField[];
    primarySourceId: string;
    primaryMetricQuery: Pick<
        MetricQuery,
        'dimensions' | 'metrics' | 'tableCalculations'
    >;
    joinKey: MergeJoinKeyPart[];
}): SortField[] => {
    const primaryFieldIds = new Set([
        ...primaryMetricQuery.dimensions,
        ...primaryMetricQuery.metrics,
        ...primaryMetricQuery.tableCalculations.map(({ name }) => name),
    ]);
    return sorts.map((sort) => {
        const keyPart = joinKey.find(
            (part) => part.fieldIdBySourceId[primarySourceId] === sort.fieldId,
        );
        if (keyPart) {
            return {
                ...sort,
                fieldId: getItemId({
                    table: MERGE_TABLE_NAME,
                    name: keyPart.name,
                }),
            };
        }
        if (primaryFieldIds.has(sort.fieldId)) {
            return {
                ...sort,
                fieldId: getItemId({
                    table: primarySourceId,
                    name: sort.fieldId,
                }),
            };
        }
        return sort;
    });
};

export const validateMergeQuery = (
    mergeQuery: MergeQuery,





    fieldTypes?: MergeFieldTypes,
): MergeQueryError[] => {
    const { sources, joinKey } = mergeQuery;
    const errors: MergeQueryError[] = [];

    if (sources.length < 2) {
        errors.push({
            kind: MergeQueryErrorKind.TOO_FEW_SOURCES,
            sourceId: null,
            fieldIds: [],
            message: 'A merge needs at least two queries.',
        });
    }

    if (sources.length > 2) {
        errors.push({
            kind: MergeQueryErrorKind.TOO_MANY_SOURCES,
            sourceId: null,
            fieldIds: [],
            message:
                'A merge joins exactly two queries. Remove the extra queries, or merge them in pairs.',
        });
    }

    const sourceIds = sources.map((source) => source.id);
    const duplicateIds = sourceIds.filter(
        (id, index) => sourceIds.indexOf(id) !== index,
    );
    duplicateIds.forEach((id) => {
        errors.push({
            kind: MergeQueryErrorKind.DUPLICATE_SOURCE_ID,
            sourceId: id,
            fieldIds: [],
            message: `More than one query uses the id "${id}".`,
        });
    });

    sources.forEach((source) => {
        if (source.id === MERGE_TABLE_NAME) {
            errors.push({
                kind: MergeQueryErrorKind.RESERVED_SOURCE_ID,
                sourceId: source.id,
                fieldIds: [],
                message: `"${MERGE_TABLE_NAME}" is reserved for the merged result's own columns. Use a different query id.`,
            });
        }
    });

    if (joinKey.length === 0) {
        errors.push({
            kind: MergeQueryErrorKind.EMPTY_JOIN_KEY,
            sourceId: null,
            fieldIds: [],
            message: 'A merge needs at least one field to join on.',
        });
    }

    const knownSourceIds = new Set(sourceIds);
    joinKey.forEach((part) => {
        sources.forEach((source) => {
            const fieldId = part.fieldIdBySourceId[source.id];
            if (fieldId === undefined) {
                errors.push({
                    kind: MergeQueryErrorKind.JOIN_KEY_COVERAGE,
                    sourceId: source.id,
                    fieldIds: [],
                    message: `Query "${source.id}" has no field to join on for "${part.name}".`,
                });
                return;
            }







            if (
                isMergeMetricSource(source) &&
                !source.metricQuery.dimensions.includes(fieldId)
            ) {
                errors.push({
                    kind: MergeQueryErrorKind.JOIN_KEY_NOT_SELECTED,
                    sourceId: source.id,
                    fieldIds: [fieldId],
                    message: `Query "${source.id}" joins on ${fieldId}, which is not a dimension it can group by. Join on a dimension of that query's explore.`,
                });
            }
        });
        Object.keys(part.fieldIdBySourceId)
            .filter((id) => !knownSourceIds.has(id))
            .forEach((id) => {
                errors.push({
                    kind: MergeQueryErrorKind.UNKNOWN_SOURCE_IN_JOIN_KEY,
                    sourceId: id,
                    fieldIds: [],
                    message: `Join key "${part.name}" references unknown query "${id}".`,
                });
            });

        if (fieldTypes === undefined) {
            return;
        }

        const joined = Object.entries(part.fieldIdBySourceId).flatMap(
            ([sourceId, fieldId]) => {
                const meta = fieldTypes[sourceId]?.[fieldId];
                return meta === undefined ? [] : [{ fieldId, meta }];
            },
        );

        const typeClasses = new Set(
            joined.map(({ meta }) => getTypeClass(meta.type)),
        );
        if (typeClasses.size > 1) {
            errors.push({
                kind: MergeQueryErrorKind.JOIN_KEY_TYPE_MISMATCH,
                sourceId: null,
                fieldIds: joined.map(({ fieldId }) => fieldId),
                message: `Join key "${part.name}" compares ${joined
                    .map(({ fieldId, meta }) => `${fieldId} (${meta.type})`)
                    .join(
                        ' to ',
                    )}. Those hold different kinds of value, so the join would either be refused or silently never match.`,
            });
            return;
        }

        const grains = new Set(
            joined
                .filter(({ meta }) => getTypeClass(meta.type) === 'temporal')
                .map(({ meta }) => meta.timeInterval ?? 'RAW'),
        );
        if (grains.size > 1) {
            errors.push({
                kind: MergeQueryErrorKind.JOIN_KEY_GRANULARITY_MISMATCH,
                sourceId: null,
                fieldIds: joined.map(({ fieldId }) => fieldId),
                message: `Join key "${part.name}" joins ${[...grains]
                    .map((grain) => String(grain).toLowerCase())
                    .join(
                        ' to ',
                    )}. Dates truncated to different grains only match where the finer one lands on the coarser one, which looks like missing data rather than a mistake.`,
            });
        }
    });

    sources.forEach((source) => {
        const unaccounted = getUnaccountedDimensions(source, joinKey);
        if (unaccounted.length > 0 && !isFanOutAccepted(sources, source.id)) {
            errors.push({
                kind: MergeQueryErrorKind.FAN_OUT,
                sourceId: source.id,
                fieldIds: unaccounted,
                message: `Query "${source.id}" carries ${unaccounted.join(
                    ', ',
                )}, which is not joined on. Merging would repeat the other queries' rows once per value. Join on it, or set repeatValues on the other queries to repeat their values on purpose.`,
            });
        }
    });

    const calculationNames = mergeQuery.tableCalculations.map(
        (calculation) => calculation.name,
    );
    calculationNames
        .filter((name, index) => calculationNames.indexOf(name) !== index)
        .forEach((name) => {
            errors.push({
                kind: MergeQueryErrorKind.DUPLICATE_CALCULATION_NAME,
                sourceId: null,
                fieldIds: [name],
                message: `More than one calculation is called "${name}".`,
            });
        });

    mergeQuery.tableCalculations
        .filter(
            ({ formula }) =>
                formula !== undefined &&
                formula.length > MAX_MERGE_TABLE_CALCULATION_FORMULA_LENGTH,
        )
        .forEach((calculation) => {
            errors.push({
                kind: MergeQueryErrorKind.CALCULATION_FORMULA_TOO_LONG,
                sourceId: null,
                fieldIds: [calculation.name],
                message: `Calculation "${calculation.name}" exceeds the ${MAX_MERGE_TABLE_CALCULATION_FORMULA_LENGTH.toLocaleString()} character formula limit.`,
            });
        });




    return errors;
};







export type RunMergeQueryRequest = {
    mergeQuery: MergeQuery;
    pivotConfiguration?: PivotConfiguration;

    csvLimit?: number | null;




    parameters?: ParametersValuesMap;
};


export type CompileMergeQueryRequest = {
    mergeQuery: MergeQuery;
    parameters?: ParametersValuesMap;
};








export type MergeTypedColumn = {

    reference: FieldId;
    type: DimensionType;
    origin: MergeFieldOrigin;
};







export type MergeTerminalWrapper = {

    orderBy: string[];
    limit: number | null;






    sourceLimitExceededSql: string | null;
};





export type MergeCompiledLeg = {
    sourceId: string;
    sql: string | null;




    metricQuery: MetricQuery | null;
};










export type ApiCompiledMergeQueryResults = {

    sql: string | null;

    legs: MergeCompiledLeg[];






    coreSql: string | null;

    typedColumns: MergeTypedColumn[] | null;

    terminalWrapper: MergeTerminalWrapper | null;




    sorts: SortField[];
    columns: MergeQueryColumns | null;

    fields: MergeQueryField[];




    itemsMap: ItemsMap;

    fieldOrigins: MergeFieldOrigins;

    parameterReferences: string[];

    usedParametersValues: ParametersValuesMap;






    fieldIdByColumn: Record<string, FieldId>;






    requiresCompose: boolean;
    errors: MergeQueryError[];
};


export const getMergeSourceTableLabel = (sourceIndex: number): string =>
    `Query ${String.fromCharCode(65 + sourceIndex)}`;






export const getMergeCompiledSqlText = (
    compiled: Pick<ApiCompiledMergeQueryResults, 'legs' | 'sql'>,
): string | null => {
    if (compiled.sql === null) return null;
    const legs = compiled.legs.map((leg, index) => {
        const label = `${getMergeSourceTableLabel(index)} ("${leg.sourceId}")`;
        return leg.sql === null
            ? `-- ${label}: existing results, nothing runs`
            : `-- ${label}: runs on the warehouse\n${leg.sql}`;
    });
    return [
        ...legs,
        `-- Merge: runs on the compose engine over the results above, read as merge_source_0, merge_source_1, ...\n${compiled.sql}`,
    ].join('\n\n');
};







export type MergeFieldOrigin =
    | {
          kind: 'source';
          sourceId: string;
          sourceFieldId: FieldId;
      }

    | {
          kind: 'joinKey';
          fieldIdBySourceId: Record<string, FieldId>;
      }

    | { kind: 'tableCalculation' };


export type MergeFieldOrigins = Record<FieldId, MergeFieldOrigin>;


export const SAVED_MERGE_QUERY_SCHEMA_VERSION = 3;

export const SAVED_MERGE_QUERY_SCHEMA_VERSION_V2 = 2;









export type SavedMergeQuerySource =
    | {
          id: string;
          kind: 'chart';
      }
    | {
          id: string;
          kind: 'query';
          metricQuery: MetricQuery;
      };







export type SavedMergeQuery = {

    primarySourceId: string;
    sources: SavedMergeQuerySource[];
    joinKey: MergeJoinKeyPart[];
    joinType: MergeJoinType;
    tableCalculations: MergeTableCalculation[];






    repeatValuesSourceIds?: string[];
};

const parseJoinType = (value: unknown): MergeJoinType =>
    (Object.values(MergeJoinType) as unknown[]).includes(value)
        ? (value as MergeJoinType)
        : MergeJoinType.FULL;





export const parseSavedMergeQuery = (
    value: unknown,
): SavedMergeQuery | null => {
    if (value === null || typeof value !== 'object') return null;
    const candidate = value as Partial<SavedMergeQuery>;

    if (
        !Array.isArray(candidate.sources) ||
        candidate.sources.length < 2 ||
        typeof candidate.primarySourceId !== 'string'
    ) {
        return null;
    }
    const sourceIds = candidate.sources.map((source) => source?.id);
    if (
        sourceIds.some((id) => typeof id !== 'string' || id.length === 0) ||
        new Set(sourceIds).size !== sourceIds.length ||
        !sourceIds.includes(candidate.primarySourceId)
    ) {
        return null;
    }
    const validSources = candidate.sources.every((source) => {
        if (source?.kind === 'chart') {
            return true;
        }
        return (
            source?.kind === 'query' &&
            source.metricQuery !== null &&
            typeof source.metricQuery === 'object' &&
            typeof source.metricQuery.exploreName === 'string'
        );
    });
    const chartSources = candidate.sources.filter(
        (source) => source?.kind === 'chart',
    );
    if (!validSources || chartSources.length !== 1) {
        return null;
    }
    if (!Array.isArray(candidate.joinKey) || candidate.joinKey.length === 0) {
        return null;
    }
    const hasCompleteJoinKeys = candidate.joinKey.every((part) => {
        if (
            typeof part?.name !== 'string' ||
            part.fieldIdBySourceId === null ||
            typeof part.fieldIdBySourceId !== 'object'
        ) {
            return false;
        }
        const fieldSourceIds = Object.keys(part.fieldIdBySourceId);
        return (
            fieldSourceIds.length === sourceIds.length &&
            sourceIds.every(
                (sourceId) =>
                    typeof sourceId === 'string' &&
                    typeof part.fieldIdBySourceId[sourceId] === 'string',
            )
        );
    });
    if (!hasCompleteJoinKeys) return null;
    const repeatValuesSourceIds = Array.isArray(candidate.repeatValuesSourceIds)
        ? candidate.repeatValuesSourceIds.filter(
              (id): id is string =>
                  typeof id === 'string' && sourceIds.includes(id),
          )
        : [];

    return {
        primarySourceId: candidate.primarySourceId,
        sources: candidate.sources,
        joinKey: candidate.joinKey,
        joinType: parseJoinType(candidate.joinType),
        tableCalculations: Array.isArray(candidate.tableCalculations)
            ? candidate.tableCalculations
            : [],
        ...(repeatValuesSourceIds.length > 0 ? { repeatValuesSourceIds } : {}),
    };
};















export type SavedMergeDefinitionQuery = {
    explore: string;
    dimensions: FieldId[];
    metrics: FieldId[];
    filters?: Filters;
    tableCalculations?: TableCalculation[];
    additionalMetrics?: AdditionalMetric[];
    customDimensions?: CustomDimension[];
    metricOverrides?: MetricOverrides;
    dimensionOverrides?: DimensionOverrides;
    timezone?: string;

    repeat?: boolean;
};

export type SavedMergeDefinitionSortDirection = 'asc' | 'desc';






export type SavedMergeDefinitionSort = {
    by: string;
    direction: SavedMergeDefinitionSortDirection;
};

export type SavedMergeDefinition = {

    chartAs?: string;

    chartRepeats?: boolean;

    queries: { [name: string]: SavedMergeDefinitionQuery };
    join: MergeJoinType;




    keys: { [chartFieldId: string]: string[] };

    keyNames?: { [chartFieldId: string]: string };
    sort?: SavedMergeDefinitionSort[];
    limit: number;
    tableCalculations?: MergeTableCalculation[];
};

const MERGE_DEFINITION_REFERENCE_SEPARATOR = '.';
const MERGE_DEFINITION_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;


export const parseMergeDefinitionReference = (
    reference: string,
): { query: string | null; fieldId: FieldId } => {
    const separator = reference.indexOf(MERGE_DEFINITION_REFERENCE_SEPARATOR);
    return separator === -1
        ? { query: null, fieldId: reference }
        : {
              query: reference.slice(0, separator),
              fieldId: reference.slice(separator + 1),
          };
};


export const getMergeDefinitionChartName = (
    merge: Pick<SavedMergeDefinition, 'chartAs'>,
    chartExploreName: string,
): string => merge.chartAs ?? chartExploreName;


export const getMergeDefinitionQueryExploreNames = (
    merge: Pick<SavedMergeDefinition, 'queries'>,
): string[] => Object.values(merge.queries).map(({ explore }) => explore);

const getMergeDefinitionJoinKey = (
    merge: Pick<SavedMergeDefinition, 'keys' | 'keyNames'>,
    chartName: string,
): MergeJoinKeyPart[] =>
    Object.entries(merge.keys).map(([chartFieldId, references]) => ({
        name: merge.keyNames?.[chartFieldId] ?? chartFieldId,
        fieldIdBySourceId: {
            [chartName]: chartFieldId,
            ...Object.fromEntries(
                references.map((reference) => {
                    const { query, fieldId } =
                        parseMergeDefinitionReference(reference);
                    return [query ?? chartName, fieldId];
                }),
            ),
        },
    }));


const resolveMergeDefinitionSortField = (
    by: string,
    merge: Pick<
        SavedMergeDefinition,
        'keys' | 'keyNames' | 'tableCalculations'
    >,
    chartName: string,
): FieldId => {
    if (merge.tableCalculations?.some(({ name }) => name === by)) {
        return getItemId({ table: MERGE_TABLE_NAME, name: by });
    }
    if (by in merge.keys) {
        return getItemId({
            table: MERGE_TABLE_NAME,
            name: merge.keyNames?.[by] ?? by,
        });
    }
    const { query, fieldId } = parseMergeDefinitionReference(by);
    return getItemId({ table: query ?? chartName, name: fieldId });
};


const toMergeDefinitionSortReference = (
    mergedFieldId: FieldId,
    {
        chartName,
        queryNames,
        joinKey,
        calculationNames,
    }: {
        chartName: string;
        queryNames: string[];
        joinKey: MergeJoinKeyPart[];
        calculationNames: string[];
    },
): string | null => {
    const calculationName = calculationNames.find(
        (name) =>
            mergedFieldId === name ||
            mergedFieldId === getItemId({ table: MERGE_TABLE_NAME, name }),
    );
    if (calculationName) return calculationName;
    const keyPart = joinKey.find(
        (part) =>
            getItemId({ table: MERGE_TABLE_NAME, name: part.name }) ===
            mergedFieldId,
    );
    if (keyPart) return keyPart.fieldIdBySourceId[chartName] ?? null;

    const names = [chartName, ...queryNames].sort(
        (a, b) => b.length - a.length,
    );
    const owner = names.find((name) => mergedFieldId.startsWith(`${name}_`));
    if (!owner) return null;
    const fieldId = mergedFieldId.slice(owner.length + 1);
    return owner === chartName
        ? fieldId
        : `${owner}${MERGE_DEFINITION_REFERENCE_SEPARATOR}${fieldId}`;
};

const toMergeDefinitionQuery = (
    metricQuery: MetricQuery,
    repeat: boolean,
): SavedMergeDefinitionQuery => ({
    explore: metricQuery.exploreName,
    dimensions: metricQuery.dimensions,
    metrics: metricQuery.metrics,
    ...(getTotalFilterRules(metricQuery.filters).length > 0
        ? { filters: metricQuery.filters }
        : {}),
    ...(metricQuery.tableCalculations.length > 0
        ? { tableCalculations: metricQuery.tableCalculations }
        : {}),
    ...(metricQuery.additionalMetrics?.length
        ? { additionalMetrics: metricQuery.additionalMetrics }
        : {}),
    ...(metricQuery.customDimensions?.length
        ? { customDimensions: metricQuery.customDimensions }
        : {}),
    ...(metricQuery.metricOverrides &&
    Object.keys(metricQuery.metricOverrides).length > 0
        ? { metricOverrides: metricQuery.metricOverrides }
        : {}),
    ...(metricQuery.dimensionOverrides &&
    Object.keys(metricQuery.dimensionOverrides).length > 0
        ? { dimensionOverrides: metricQuery.dimensionOverrides }
        : {}),
    ...(metricQuery.timezone ? { timezone: metricQuery.timezone } : {}),
    ...(repeat ? { repeat: true } : {}),
});






export const buildSavedMergeDefinition = ({
    mergeQuery,
    chartSourceId,
}: {
    mergeQuery: MergeQuery;
    chartSourceId: string;
}): SavedMergeDefinition => {
    const chartSource = mergeQuery.sources.find(
        (source) => source.id === chartSourceId,
    );
    if (!chartSource || !isMergeMetricSource(chartSource)) {
        throw new Error('A saved merge requires the chart query.');
    }
    const others = mergeQuery.sources.filter(
        (source) => source.id !== chartSourceId,
    );
    const queries = Object.fromEntries(
        others.map((source) => {
            if (!isMergeMetricSource(source)) {
                throw new Error(
                    'A merge over existing query results cannot be saved to a chart.',
                );
            }
            return [
                source.id,
                toMergeDefinitionQuery(
                    source.metricQuery,
                    source.repeatValues === true,
                ),
            ];
        }),
    );
    const keys = Object.fromEntries(
        mergeQuery.joinKey.map((part) => {
            const chartFieldId = part.fieldIdBySourceId[chartSourceId];
            if (!chartFieldId) {
                throw new Error('Every join key needs the chart query.');
            }
            return [
                chartFieldId,
                others.map(
                    (source) =>
                        `${source.id}${MERGE_DEFINITION_REFERENCE_SEPARATOR}${part.fieldIdBySourceId[source.id]}`,
                ),
            ];
        }),
    );
    const keyNames = Object.fromEntries(
        mergeQuery.joinKey.flatMap((part) => {
            const chartFieldId = part.fieldIdBySourceId[chartSourceId];
            return part.name === chartFieldId
                ? []
                : [[chartFieldId, part.name]];
        }),
    );
    const sortContext = {
        chartName: chartSourceId,
        queryNames: others.map(({ id }) => id),
        joinKey: mergeQuery.joinKey,
        calculationNames: mergeQuery.tableCalculations.map(({ name }) => name),
    };
    const sort = (mergeQuery.sorts ?? []).flatMap((field) => {
        const by = toMergeDefinitionSortReference(field.fieldId, sortContext);
        return by === null
            ? []
            : [{ by, direction: field.descending ? 'desc' : 'asc' } as const];
    });
    const chartRepeats = chartSource.repeatValues === true;
    return {
        ...(chartSourceId !== chartSource.metricQuery.exploreName
            ? { chartAs: chartSourceId }
            : {}),
        queries,
        join: mergeQuery.joinType,
        keys,
        ...(Object.keys(keyNames).length > 0 ? { keyNames } : {}),
        ...(sort.length > 0 ? { sort } : {}),
        limit: mergeQuery.limit,
        ...(mergeQuery.tableCalculations.length > 0
            ? { tableCalculations: mergeQuery.tableCalculations }
            : {}),
        ...(chartRepeats ? { chartRepeats: true } : {}),
    };
};


export const buildMergeQueryFromMergeDefinition = (
    chartMetricQuery: MetricQuery,
    merge: SavedMergeDefinition,
): MergeQuery => {
    const chartName = getMergeDefinitionChartName(
        merge,
        chartMetricQuery.exploreName,
    );
    const sources: MergeQueryMetricSource[] = [
        {
            id: chartName,
            metricQuery: chartMetricQuery,
            ...(merge.chartRepeats ? { repeatValues: true } : {}),
        },
        ...Object.entries(merge.queries).map(
            ([name, query]): MergeQueryMetricSource => {
                const { explore, repeat, ...intent } = query;
                return {
                    id: name,
                    metricQuery: {
                        exploreName: explore,
                        ...intent,
                        filters: query.filters ?? {},
                        tableCalculations: query.tableCalculations ?? [],
                        sorts: [],
                        limit: merge.limit,
                    },
                    ...(repeat ? { repeatValues: true } : {}),
                };
            },
        ),
    ];
    return {
        sources,
        joinKey: getMergeDefinitionJoinKey(merge, chartName),
        joinType: merge.join,
        tableCalculations: merge.tableCalculations ?? [],
        sorts: (merge.sort ?? []).map(({ by, direction }) => ({
            fieldId: resolveMergeDefinitionSortField(by, merge, chartName),
            descending: direction === 'desc',
        })),
        limit: merge.limit,
    };
};





export const buildMergeQueryFromSaved = (
    chartMetricQuery: MetricQuery,
    saved: SavedMergeQuery,
): MergeQuery => {
    const repeating = new Set(saved.repeatValuesSourceIds ?? []);
    const sources = saved.sources.map((source): MergeQuerySource => {
        const repeat = repeating.has(source.id) ? { repeatValues: true } : {};
        if (source.kind === 'chart') {
            return { ...repeat, id: source.id, metricQuery: chartMetricQuery };
        }
        return { ...repeat, id: source.id, metricQuery: source.metricQuery };
    });
    const primaryIndex = sources.findIndex(
        (source) => source.id === saved.primarySourceId,
    );
    if (primaryIndex > 0) {
        sources.unshift(...sources.splice(primaryIndex, 1));
    }
    return {
        sources,
        joinKey: saved.joinKey,
        joinType: saved.joinType,
        tableCalculations: saved.tableCalculations,


        sorts: toMergedSorts({
            sorts: chartMetricQuery.sorts,
            primarySourceId: saved.primarySourceId,
            primaryMetricQuery: chartMetricQuery,
            joinKey: saved.joinKey,
        }),
        limit: chartMetricQuery.limit,
    };
};








export const upgradeSavedMergeQuery = (
    saved: SavedMergeQuery,
    chartMetricQuery: MetricQuery,
): SavedMergeDefinition | null => {
    const chartSource = saved.sources.find((source) => source.kind === 'chart');
    if (!chartSource || chartSource.id !== saved.primarySourceId) return null;
    return buildSavedMergeDefinition({
        mergeQuery: buildMergeQueryFromSaved(chartMetricQuery, saved),
        chartSourceId: chartSource.id,
    });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');

const isMergeDefinitionName = (value: unknown): value is string =>
    typeof value === 'string' &&
    MERGE_DEFINITION_NAME_PATTERN.test(value) &&
    value !== MERGE_TABLE_NAME;

const parseMergeDefinitionQuery = (
    candidate: unknown,
): SavedMergeDefinitionQuery | null => {
    if (
        !isRecord(candidate) ||
        typeof candidate.explore !== 'string' ||
        !isStringArray(candidate.dimensions) ||
        !isStringArray(candidate.metrics) ||
        (candidate.filters !== undefined && !isRecord(candidate.filters)) ||
        (candidate.tableCalculations !== undefined &&
            !Array.isArray(candidate.tableCalculations)) ||
        (candidate.repeat !== undefined &&
            typeof candidate.repeat !== 'boolean')
    ) {
        return null;
    }
    return toMergeDefinitionQuery(
        {
            exploreName: candidate.explore,
            dimensions: candidate.dimensions,
            metrics: candidate.metrics,
            filters: (candidate.filters as Filters | undefined) ?? {},
            tableCalculations:
                (candidate.tableCalculations as
                    | TableCalculation[]
                    | undefined) ?? [],
            sorts: [],
            limit: 0,
            additionalMetrics: Array.isArray(candidate.additionalMetrics)
                ? (candidate.additionalMetrics as AdditionalMetric[])
                : undefined,
            customDimensions: Array.isArray(candidate.customDimensions)
                ? (candidate.customDimensions as CustomDimension[])
                : undefined,
            metricOverrides: isRecord(candidate.metricOverrides)
                ? (candidate.metricOverrides as MetricOverrides)
                : undefined,
            dimensionOverrides: isRecord(candidate.dimensionOverrides)
                ? (candidate.dimensionOverrides as DimensionOverrides)
                : undefined,
            timezone:
                typeof candidate.timezone === 'string'
                    ? candidate.timezone
                    : undefined,
        },
        candidate.repeat === true,
    );
};

const parseMergeDefinitionKeys = (
    candidate: unknown,
    queryNames: string[],
): SavedMergeDefinition['keys'] | null => {
    if (!isRecord(candidate) || Object.keys(candidate).length === 0)
        return null;
    const entries = Object.entries(candidate).map(
        ([chartFieldId, references]): [string, string[]] | null => {
            if (chartFieldId.length === 0 || !isStringArray(references)) {
                return null;
            }

            const referenced = references.map(
                (reference) => parseMergeDefinitionReference(reference).query,
            );
            const complete =
                referenced.length === queryNames.length &&
                queryNames.every((name) => referenced.includes(name)) &&
                references.every(
                    (reference) =>
                        parseMergeDefinitionReference(reference).fieldId
                            .length > 0,
                );
            return complete ? [chartFieldId, references] : null;
        },
    );
    return entries.every((entry) => entry !== null)
        ? Object.fromEntries(entries as [string, string[]][])
        : null;
};






export const parseSavedMergeDefinition = (
    value: unknown,
): SavedMergeDefinition | null => {
    if (!isRecord(value)) return null;
    const rawQueries = value.queries;
    if (!isRecord(rawQueries)) return null;
    const queryNames = Object.keys(rawQueries);
    if (
        queryNames.length === 0 ||
        !queryNames.every(isMergeDefinitionName) ||
        (value.chartAs !== undefined &&
            (!isMergeDefinitionName(value.chartAs) ||
                queryNames.includes(value.chartAs)))
    ) {
        return null;
    }
    const parsedQueries = queryNames.map((name) => [
        name,
        parseMergeDefinitionQuery(rawQueries[name]),
    ]);
    if (parsedQueries.some(([, query]) => query === null)) return null;
    if (!(Object.values(MergeJoinType) as unknown[]).includes(value.join)) {
        return null;
    }
    const keys = parseMergeDefinitionKeys(value.keys, queryNames);
    if (keys === null) return null;
    if (
        value.keyNames !== undefined &&
        (!isRecord(value.keyNames) ||
            !Object.entries(value.keyNames).every(
                ([chartFieldId, name]) =>
                    chartFieldId in keys &&
                    typeof name === 'string' &&
                    name.length > 0,
            ))
    ) {
        return null;
    }
    if (
        value.sort !== undefined &&
        (!Array.isArray(value.sort) ||
            !value.sort.every(
                (sort: unknown) =>
                    isRecord(sort) &&
                    typeof sort.by === 'string' &&
                    (sort.direction === 'asc' || sort.direction === 'desc'),
            ))
    ) {
        return null;
    }
    if (
        typeof value.limit !== 'number' ||
        (value.tableCalculations !== undefined &&
            !Array.isArray(value.tableCalculations)) ||
        (value.chartRepeats !== undefined &&
            typeof value.chartRepeats !== 'boolean')
    ) {
        return null;
    }
    const keyNames = value.keyNames as SavedMergeDefinition['keyNames'];
    const sort = value.sort as SavedMergeDefinitionSort[] | undefined;
    const tableCalculations = value.tableCalculations as
        | MergeTableCalculation[]
        | undefined;
    return {
        ...(value.chartAs !== undefined
            ? { chartAs: value.chartAs as string }
            : {}),
        queries: Object.fromEntries(
            parsedQueries,
        ) as SavedMergeDefinition['queries'],
        join: value.join as MergeJoinType,
        keys,
        ...(keyNames && Object.keys(keyNames).length > 0 ? { keyNames } : {}),
        ...(sort && sort.length > 0 ? { sort } : {}),
        limit: value.limit,
        ...(tableCalculations && tableCalculations.length > 0
            ? { tableCalculations }
            : {}),
        ...(value.chartRepeats === true ? { chartRepeats: true } : {}),
    };
};






export const parseStoredMergeDefinition = ({
    schemaVersion,
    value,
    chartMetricQuery,
}: {
    schemaVersion: number;
    value: unknown;
    chartMetricQuery: MetricQuery;
}): SavedMergeDefinition | null => {
    switch (schemaVersion) {
        case SAVED_MERGE_QUERY_SCHEMA_VERSION:
            return parseSavedMergeDefinition(value);
        case SAVED_MERGE_QUERY_SCHEMA_VERSION_V2: {
            const saved = parseSavedMergeQuery(value);
            return saved
                ? upgradeSavedMergeQuery(saved, chartMetricQuery)
                : null;
        }
        default:
            return null;
    }
};


export const normalizeSavedMergeDefinition = (
    value: SavedMergeDefinition | SavedMergeQuery,
    chartMetricQuery: MetricQuery,
): SavedMergeDefinition | null =>
    'queries' in value
        ? parseSavedMergeDefinition(value)
        : upgradeSavedMergeQuery(value, chartMetricQuery);
