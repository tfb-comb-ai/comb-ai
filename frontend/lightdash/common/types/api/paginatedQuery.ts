// @ts-nocheck
import { type ParametersValuesMap, type PivotConfiguration } from '../..';
import type { QueryExecutionContext } from '../analytics';
import type { ConditionalFormattingConfig } from '../conditionalFormatting';
import type { DocumentQueryReference } from '../document';
import type { DownloadFileType } from '../downloadFile';
import type { AndFilterGroup, DashboardFilters, Filters } from '../filter';
import { type MergeQuery, type MetricSourcedMergeQuery } from '../mergeQuery';
import type { MetricQueryRequest, SortField } from '../metricQuery';
import type { PivotConfig } from '../pivot';
import type {
    ExternalSourceTableReference,
    QuerySourceTableName,
} from '../querySources';
import type { DateGranularity } from '../timeFrames';
import type { UUID } from './uuid';

type CommonExecuteQueryRequestParams = {
    context?: QueryExecutionContext;
    invalidateCache?: boolean;
    usePreAggregateCache?: boolean;
    parameters?: ParametersValuesMap;
};

export type DateZoom = {
    granularity?: DateGranularity | string;
    xAxisFieldId?: string;
};

export type ExecuteAsyncMetricQueryRequestParams =
    CommonExecuteQueryRequestParams & {
        query: Omit<MetricQueryRequest, 'csvLimit'>;
        dateZoom?: DateZoom;
        pivotConfiguration?: PivotConfiguration;



        dashboardFilters?: DashboardFilters;
    };

export type ExecuteAsyncSavedChartRequestParams =
    CommonExecuteQueryRequestParams & {
        chartUuid: string;
        versionUuid?: string;
        limit?: number | null | undefined;
        pivotResults?: boolean;

        filters?: Filters;



        dashboardFilters?: DashboardFilters;
    };

export type ExecuteAsyncDashboardChartRequestParams =
    CommonExecuteQueryRequestParams & {
        chartUuid: string;
        tileUuid: string;
        dashboardUuid: string;
        dashboardFilters: DashboardFilters;
        dashboardSorts: SortField[];
        dateZoom?: DateZoom;
        limit?: number | null | undefined;
        pivotResults?: boolean;


        includeUnpublishedDraft?: boolean;
    };


export type ExecuteAsyncMergeQueryRequestParams =
    CommonExecuteQueryRequestParams & {






        mergeQuery: MetricSourcedMergeQuery;
        pivotConfiguration?: PivotConfiguration;
    };


export type ExecuteAsyncComposeMergeQueryRequestParams =
    CommonExecuteQueryRequestParams & {
        mergeQuery: MergeQuery;
        pivotConfiguration?: PivotConfiguration;
    };

export type ExecuteAsyncSqlQueryRequestParams =
    CommonExecuteQueryRequestParams & {
        sql: string;
        limit?: number;
        pivotConfiguration?: PivotConfiguration;
    };

export type ExecuteAsyncComposeSqlQueryRequestParams =
    CommonExecuteQueryRequestParams & {
        sql: string;
        limit?: number;












        references?: Record<string, UUID>;
    };

export type ExecuteAsyncExternalSqlQueryRequestParams =
    CommonExecuteQueryRequestParams & {
        sql: string;
        limit?: number;

        tables: Record<QuerySourceTableName, ExternalSourceTableReference>;
    };

export type ExecuteAsyncUnderlyingDataRequestParams =
    CommonExecuteQueryRequestParams & {
        underlyingDataSourceQueryUuid: string;
        underlyingDataItemId?: string;
        filters: Filters;
        dateZoom?: DateZoom;
        limit?: number | null;
        sorts?: SortField[];
    };

export type ExecuteAsyncSqlChartByUuidRequestParams =
    CommonExecuteQueryRequestParams & {
        savedSqlUuid: string;
        limit?: number;
    };

export type ExecuteAsyncSqlChartBySlugRequestParams =
    CommonExecuteQueryRequestParams & {
        slug: string;
        limit?: number;
    };

export type ExecuteAsyncSqlChartRequestParams =
    | ExecuteAsyncSqlChartByUuidRequestParams
    | ExecuteAsyncSqlChartBySlugRequestParams;

export const isExecuteAsyncSqlChartByUuidParams = (
    params: ExecuteAsyncSqlChartRequestParams,
): params is ExecuteAsyncSqlChartByUuidRequestParams =>
    'savedSqlUuid' in params;

type ExecuteAsyncDashboardSqlChartCommonParams =
    CommonExecuteQueryRequestParams & {
        dashboardUuid: string;
        tileUuid: string;
        dashboardFilters: DashboardFilters;
        dashboardSorts: SortField[];
        limit?: number;
    };

export type ExecuteAsyncDashboardSqlChartByUuidRequestParams =
    ExecuteAsyncDashboardSqlChartCommonParams & {
        savedSqlUuid: string;
    };

export type ExecuteAsyncDashboardSqlChartBySlugRequestParams =
    ExecuteAsyncDashboardSqlChartCommonParams & {
        slug: string;
    };

export type ExecuteAsyncDashboardSqlChartRequestParams =
    | ExecuteAsyncDashboardSqlChartByUuidRequestParams
    | ExecuteAsyncDashboardSqlChartBySlugRequestParams;

export const isExecuteAsyncDashboardSqlChartByUuidParams = (
    params: ExecuteAsyncDashboardSqlChartRequestParams,
): params is ExecuteAsyncDashboardSqlChartByUuidRequestParams =>
    'savedSqlUuid' in params;

export type DownloadAsyncQueryResultsRequestParams = {
    queryUuid: string;
    type?: DownloadFileType;
    onlyRaw?: boolean;
    showTableNames?: boolean;
    customLabels?: Record<string, string>;
    columnOrder?: string[];
    hiddenFields?: string[];
    pivotConfig?: PivotConfig;
    exportPivotedData?: boolean;
    attachmentDownloadName?: string;
    conditionalFormattings?: ConditionalFormattingConfig[];
    showColumnTotals?: boolean;
};

export type ExecuteAsyncFieldValueSearchRequestParams =
    CommonExecuteQueryRequestParams & {
        table: string;
        fieldId: string;
        search: string;
        limit?: number;
        filters?: AndFilterGroup;
        forceRefresh?: boolean;
    };

export type ExecuteAsyncQueryRequestParams = (
    | ExecuteAsyncMetricQueryRequestParams
    | ExecuteAsyncMergeQueryRequestParams
    | ExecuteAsyncComposeMergeQueryRequestParams
    | ExecuteAsyncSqlQueryRequestParams
    | ExecuteAsyncComposeSqlQueryRequestParams
    | ExecuteAsyncSavedChartRequestParams
    | ExecuteAsyncDashboardChartRequestParams
    | ExecuteAsyncUnderlyingDataRequestParams
    | ExecuteAsyncDashboardSqlChartRequestParams
    | ExecuteAsyncFieldValueSearchRequestParams
) & { documentSource?: DocumentQueryReference };


export const getDateZoomFromRequestParameters = (
    params: ExecuteAsyncQueryRequestParams | undefined,
): DateZoom | undefined =>
    params && 'dateZoom' in params ? params.dateZoom : undefined;




export type CalculateTotalKind =
    | 'grandTotal'
    | 'columnTotal'
    | 'rowTotal'
    | 'columnSubtotal'
    | 'rowSubtotal';

export type ExecuteAsyncCalculateTotalRequestParams = {
    kind: CalculateTotalKind;


    subtotalDimensions?: string[];
    invalidateCache?: boolean;
};
