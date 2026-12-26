// @ts-nocheck
import { type QueryExecutionContext } from './analytics';
import { type UUID } from './api/uuid';
import {
    type CustomDimension,
    type DimensionType,
    type FieldId,
    type TableCalculation,
} from './field';
import {
    type AdditionalMetric,
    type DimensionOverrides,
    type MetricOverrides,
    type MetricQueryRequest,
    type SortField,
} from './metricQuery';
import { type ParametersValuesMap } from './parameters';
import { type PivotConfiguration } from './pivot';
import { type QueryHistoryStatus } from './queryHistory';











export enum QuerySourceType {

    SEMANTIC_LAYER = 'semanticLayer',

    SQL = 'sql',





    DUCKDB = 'duckdb',

    EXTERNAL = 'external',
}








export type QueryNodeId = string;







export type QuerySourceTableName = string;







export type QueryResultReference = string;










export type SemanticLayerSourceQuery = {
    sourceType: QuerySourceType.SEMANTIC_LAYER;

    nodeId?: QueryNodeId;
    exploreName: string;

    dimensions: FieldId[];

    metrics: FieldId[];






    filters?: MetricQueryRequest['filters'];

    sorts?: SortField[];

    limit?: number;

    tableCalculations?: TableCalculation[];

    additionalMetrics?: AdditionalMetric[];

    customDimensions?: CustomDimension[];

    metricOverrides?: MetricOverrides;

    dimensionOverrides?: DimensionOverrides;

    timezone?: string;





    pivotConfiguration?: PivotConfiguration;
};


export type SqlSourceQuery = {
    sourceType: QuerySourceType.SQL;

    nodeId?: QueryNodeId;
    sql: string;
    limit?: number;





    pivotConfiguration?: PivotConfiguration;
};











export type DuckdbSourceQuery = {
    sourceType: QuerySourceType.DUCKDB;

    nodeId?: QueryNodeId;
    sql: string;
    limit?: number;










    references?:
        | QueryNodeId[]
        | Record<QuerySourceTableName, QueryResultReference>;






    pivotConfiguration?: PivotConfiguration;
};





export type ExternalSourceTableReference = string;


export type ExternalSourceQuery = {
    sourceType: QuerySourceType.EXTERNAL;

    nodeId?: QueryNodeId;
    sql: string;
    limit?: number;
    tables:
        | ExternalSourceTableReference[]
        | Record<QuerySourceTableName, ExternalSourceTableReference>;





    pivotConfiguration?: PivotConfiguration;
};






export type SourceQuery =
    | SemanticLayerSourceQuery
    | SqlSourceQuery
    | DuckdbSourceQuery
    | ExternalSourceQuery;


export type QuerySourceSchemaColumn = {
    reference: string;
    type: DimensionType;
    label: string | null;
    description: string | null;
};





export type QuerySourceSchemaTable = {
    reference: string;
    label: string | null;
    description: string | null;
    columns: QuerySourceSchemaColumn[];
};


export type QuerySourceSchema = {
    sourceType: QuerySourceType;
    tables: QuerySourceSchemaTable[];
};


export type QuerySourceDefinition = {
    sourceType: QuerySourceType;
    label: string;
    description: string;
};

export type ExecuteSourceQueriesRequestParams = {






    queries: SourceQuery[];
    context?: QueryExecutionContext;





    parameters?: ParametersValuesMap;

    invalidateCache?: boolean;
};


export type SourceQuerySubmission = {
    nodeId: QueryNodeId;
    sourceType: QuerySourceType;
    queryUuid: UUID;
};

export type ApiExecuteSourceQueriesResults = {
    queries: SourceQuerySubmission[];
};


export type SourceQueryStatus = {
    queryUuid: UUID;
    status: QueryHistoryStatus;
    error: string | null;
};

export type ApiGetSourceQueryStatusResults = {
    statuses: SourceQueryStatus[];
};

export type ApiListQuerySourcesResults = {
    sources: QuerySourceDefinition[];
};

export type ApiScanQuerySourceSchemaResults = QuerySourceSchema;
