// @ts-nocheck
import type { PivotConfiguration, ResultColumns } from '..';
import type { PivotValuesColumn } from '../visualizations/types';
import type { QueryExecutionContext } from './analytics';
import type { ExecuteAsyncQueryRequestParams } from './api/paginatedQuery';
import type { AuthType } from './auth';
import type { ItemsMap } from './field';
import type { MetricQuery } from './metricQuery';
import type { ParametersValuesMap } from './parameters';
import type { WarehouseTypes } from './projects';

export interface IWarehouseQueryMetadata {
    type: WarehouseTypes;
}

export interface BigQueryWarehouseQueryMetadata extends IWarehouseQueryMetadata {
    type: WarehouseTypes.BIGQUERY;
    jobLocation: string;
}

export type WarehouseQueryMetadata = BigQueryWarehouseQueryMetadata;

export enum QueryHistoryStatus {
    PENDING = 'pending',
    QUEUED = 'queued',
    EXECUTING = 'executing',
    EXPIRED = 'expired',
    READY = 'ready',
    ERROR = 'error',
    CANCELLED = 'cancelled',
}



export type PreAggregateExecutionEngine = 'duckdb' | 'project_warehouse';


export type PreAggregateFallbackReason =
    | 'duckdb_execution_error'
    | 'external_execution_error';

export type QueryHistory = {
    queryUuid: string;
    createdAt: Date;
    createdBy: string | null;
    createdByUserUuid: string | null;
    createdByAccount: string | null;
    createdByActorType: AuthType | null;
    organizationUuid: string;
    projectUuid: string | null;
    warehouseQueryId: string | null;
    warehouseQueryMetadata: WarehouseQueryMetadata | null;
    context: QueryExecutionContext;
    defaultPageSize: number | null;
    compiledSql: string;
    metricQuery: MetricQuery;
    fields: ItemsMap;
    requestParameters: ExecuteAsyncQueryRequestParams;


    usedParameters: ParametersValuesMap | null;
    status: QueryHistoryStatus;
    totalRowCount: number | null;
    warehouseExecutionTimeMs: number | null;
    error: string | null;
    erroredAt: Date | null;
    cacheKey: string;
    pivotConfiguration: PivotConfiguration | null;
    pivotValuesColumns: Record<string, PivotValuesColumn> | null;
    pivotTotalColumnCount: number | null;
    resultsFileName: string | null;
    resultsCreatedAt: Date | null;
    resultsUpdatedAt: Date | null;
    resultsExpiresAt: Date | null;
    columns: ResultColumns | null;
    originalColumns: ResultColumns | null;
    preAggregateCompiledSql: string | null;
    preAggregateExecution: PreAggregateExecutionEngine | null;
    preAggregateFallbackReason: PreAggregateFallbackReason | null;
    processingStartedAt: Date | null;
};









export type DuckdbExecutionSpec = {

    references: Record<string, string>;

    engine: 'scopedToReferencedResults';
    columns:
        | {
              mode: 'discover';
              limit: number | null;
              parameters: ParametersValuesMap;
          }
        | { mode: 'supplied' };

    guard: {
        legLabelByReferenceTable: Record<string, string>;
        sourceRowCap: number;
    } | null;

    storedCompiledSql: string | null;

    referenceLabels: Record<string, string>;

    invalidateCache: boolean;

    cacheHit: boolean;
    refusal: { kind: 'row_cap' } | null;
};
