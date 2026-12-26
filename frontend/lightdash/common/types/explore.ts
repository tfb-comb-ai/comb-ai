// @ts-nocheck
import {
    type DbtModelJoinType,
    type FieldSetDefinition,
    type LineageGraph,
    type SupportedDbtAdapter,
} from './dbt';
import { type ExternalSourceRef } from './externalSources';
import {
    type CompiledDimension,
    type CompiledMetric,
    type Dimension,
    type Metric,
    type Source,
} from './field';
import { type LightdashProjectConfig } from './lightdashProjectConfig';
import { type ParametersValuesMap } from './parameters';
import { type PreAggregateDef } from './preAggregate';
import { type TableBase } from './table';
import { type TimeFrames } from './timeFrames';

export enum JoinRelationship {
    ONE_TO_MANY = 'one-to-many',
    MANY_TO_ONE = 'many-to-one',
    ONE_TO_ONE = 'one-to-one',
    MANY_TO_MANY = 'many-to-many',
}

export type ExploreJoin = {
    table: string;
    sqlOn: string;
    type?: DbtModelJoinType;
    alias?: string;
    label?: string;
    hidden?: boolean;
    fields?: string[];
    always?: boolean;
    relationship?: JoinRelationship;
    description?: string;
};

export type CompiledExploreJoin = Pick<
    ExploreJoin,
    'table' | 'sqlOn' | 'type' | 'hidden' | 'always' | 'relationship'
> & {
    compiledSqlOn: string;
    tablesReferences?: string[];
    parameterReferences?: string[];
};

export type CompiledTable = TableBase & {
    dimensions: Record<string, CompiledDimension>;
    metrics: Record<string, CompiledMetric>;
    lineageGraph: LineageGraph;
    source?: Source | undefined;
    uncompiledSqlWhere?: string;
    parameterReferences?: string[];
    parameters?: LightdashProjectConfig['parameters'];
    sets?: Record<string, FieldSetDefinition>;
};

export enum ExploreType {
    VIRTUAL = 'virtual',
    DEFAULT = 'default',
    PRE_AGGREGATE = 'pre_aggregate',
    EXTERNAL_SOURCE = 'external_source',
}





export const USER_MANAGED_EXPLORE_TYPES = [
    ExploreType.VIRTUAL,
    ExploreType.EXTERNAL_SOURCE,
] as const;

export const isUserManagedExplore = (explore: {
    type?: ExploreType;
}): boolean =>
    explore.type !== undefined &&
    (USER_MANAGED_EXPLORE_TYPES as readonly ExploreType[]).includes(
        explore.type,
    );

export enum InlineErrorType {

    METADATA_PARSE_ERROR = 'METADATA_PARSE_ERROR',
    NO_DIMENSIONS_FOUND = 'NO_DIMENSIONS_FOUND',

    SKIPPED_JOIN = 'SKIPPED_JOIN',
    MISSING_TABLE = 'MISSING_TABLE',
    FIELD_ERROR = 'FIELD_ERROR',
    SET_VALIDATION_ERROR = 'SET_VALIDATION_ERROR',
    SHOW_UNDERLYING_VALUES_ERROR = 'SHOW_UNDERLYING_VALUES_ERROR',
    INVALID_PARAMETER = 'INVALID_PARAMETER',
    DUPLICATE_FIELD_NAME = 'DUPLICATE_FIELD_NAME',
    WAREHOUSE_COLUMN_ERROR = 'WAREHOUSE_COLUMN_ERROR',
}

export type InlineError = {
    type: InlineErrorType;
    message: string;
};

export type PreAggregateSource = {
    sourceExploreName: string;
    preAggregateName: string;

    externalTable?: string;
};

export type CustomMetaValue = string | number | boolean;

export type Explore = {
    name: string;
    label: string;
    tags: string[];

    groupLabel?: string;






    groups?: string[];
    baseTable: string;
    joinedTables: CompiledExploreJoin[];
    tables: { [tableName: string]: CompiledTable };
    unfilteredTables?: { [tableName: string]: CompiledTable };
    targetDatabase: SupportedDbtAdapter;
    warehouse?: string;
    databricksCompute?: string;
    ymlPath?: string;
    sqlPath?: string;
    type?: ExploreType;
    caseSensitive?: boolean;

    spotlight?: {
        visibility: LightdashProjectConfig['spotlight']['default_visibility'];
        categories?: string[];
        owner?: string;
    };
    aiHint?: string | string[];
    customMeta?: Record<string, CustomMetaValue>;
    parameters?: LightdashProjectConfig['parameters'];


    granularityLabels?: Partial<Record<TimeFrames, string>>;
    savedParameterValues?: ParametersValuesMap;
    preAggregates?: PreAggregateDef[];
    preAggregateSource?: PreAggregateSource;

    externalSource?: ExternalSourceRef;




    warnings?: InlineError[];
};

export type ExploreError = Partial<Explore> &
    Pick<Explore, 'name' | 'label' | 'groupLabel' | 'groups'> & {
        errors: InlineError[];
    };





export const isExploreError = (
    explore: Explore | ExploreError,
): explore is ExploreError => 'errors' in explore;

type ExploreSplitCandidateTable = Pick<CompiledTable, 'originalName'>;

type ValidExploreSplitCandidateSource = {
    name: string;
    baseTable: string;
    tables: Record<string, ExploreSplitCandidateTable>;
};

type FailedExploreSplitCandidateSource = {
    name: string;
    errors: unknown;
    baseTable?: string;
    tables?: Record<string, ExploreSplitCandidateTable>;
};

type ExploreSplitCandidateSource =
    | ValidExploreSplitCandidateSource
    | FailedExploreSplitCandidateSource;

export const getExploreSplitCandidates = (
    exploreName: string,
    explores: ExploreSplitCandidateSource[],
): string[] => {
    const candidates = explores.flatMap((explore) => {
        if ('errors' in explore) return [];
        const baseTable = explore.tables[explore.baseTable];


        return baseTable?.originalName === exploreName &&
            explore.name.endsWith(`__${exploreName}`)
            ? [explore.name]
            : [];
    });

    return [...new Set(candidates)].sort();
};

type SummaryExploreFields =
    | 'name'
    | 'label'
    | 'tags'
    | 'groupLabel'
    | 'groups'
    | 'type'
    | 'preAggregateSource'
    | 'externalSource'
    | 'aiHint'
    | 'customMeta'
    | 'warnings';
type SummaryExploreErrorFields =
    | 'name'
    | 'label'
    | 'tags'
    | 'groupLabel'
    | 'groups'
    | 'type'
    | 'aiHint'
    | 'customMeta'
    | 'errors';
type SummaryExtraFields = {
    description?: string;
    schemaName: string;
    databaseName: string;
};

export type SummaryExplore =
    | (Pick<Explore, SummaryExploreFields> & SummaryExtraFields)
    | (Pick<ExploreError, SummaryExploreErrorFields> &
          Partial<SummaryExtraFields>);





export const isSummaryExploreError = (
    summary: SummaryExplore,
): summary is Pick<ExploreError, SummaryExploreErrorFields> &
    Partial<SummaryExtraFields> =>
    'errors' in summary &&
    summary.errors !== null &&
    summary.errors !== undefined;

export type Table = TableBase & {
    dimensions: { [fieldName: string]: Dimension };
    metrics: { [fieldName: string]: Metric };
    lineageGraph: LineageGraph;
    source?: Source;
    parameters?: LightdashProjectConfig['parameters'];
    sets?: Record<string, FieldSetDefinition>;
};

export enum CustomViewType {
    VIRTUAL = 'virtual',
    WRITE_BACK = 'write_back',
}
