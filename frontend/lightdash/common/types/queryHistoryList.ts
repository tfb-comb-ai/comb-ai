// @ts-nocheck
import { QueryExecutionContext } from './analytics';
import type { ExecuteAsyncQueryRequestParams } from './api/paginatedQuery';
import type { ApiSuccess } from './api/success';
import type { KnexPaginateArgs } from './knex-paginate';
import type { MetricQuery } from './metricQuery';
import type { QueryHistoryStatus } from './queryHistory';






export enum QueryTrigger {
    INTERACTIVE = 'interactive',
    APPS = 'apps',
    SCHEDULED = 'scheduled',
}





export const QUERY_TRIGGER_BY_CONTEXT: Record<
    QueryExecutionContext,
    QueryTrigger
> = {
    [QueryExecutionContext.EXPLORE]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.SQL_RUNNER]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.COMPOSE_SQL_RUNNER]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.MULTI_SOURCE_QUERY]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.CHART]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.CHART_HISTORY]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.SQL_CHART]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.VIEW_UNDERLYING_DATA]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.CALCULATE_TOTAL]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.CALCULATE_SUBTOTAL]: QueryTrigger.INTERACTIVE,

    [QueryExecutionContext.API]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.CLI]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.AI]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.MCP_RUN_METRIC_QUERY]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.MCP_RUN_SQL]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.MCP_SEARCH_FIELD_VALUES]: QueryTrigger.INTERACTIVE,
    [QueryExecutionContext.DASHBOARD]: QueryTrigger.APPS,


    [QueryExecutionContext.METRICS_EXPLORER]: QueryTrigger.APPS,
    [QueryExecutionContext.AUTOREFRESHED_DASHBOARD]: QueryTrigger.APPS,
    [QueryExecutionContext.FILTER_AUTOCOMPLETE]: QueryTrigger.APPS,
    [QueryExecutionContext.DATA_APP_SAMPLE]: QueryTrigger.APPS,
    [QueryExecutionContext.EMBED]: QueryTrigger.APPS,
    [QueryExecutionContext.ALERT]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.SCHEDULED_DELIVERY]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.CSV]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.GSHEETS]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.SCHEDULED_GSHEETS_CHART]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.SCHEDULED_GSHEETS_DASHBOARD]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.SCHEDULED_GSHEETS_SQL_CHART]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.SCHEDULED_CHART]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.SCHEDULED_DASHBOARD]: QueryTrigger.SCHEDULED,
    [QueryExecutionContext.PRE_AGGREGATE_MATERIALIZATION]:
        QueryTrigger.SCHEDULED,
};

export const getQueryTrigger = (context: QueryExecutionContext): QueryTrigger =>
    QUERY_TRIGGER_BY_CONTEXT[context];

export const getContextsForTrigger = (
    trigger: QueryTrigger,
): QueryExecutionContext[] =>
    Object.values(QueryExecutionContext).filter(
        (context) => QUERY_TRIGGER_BY_CONTEXT[context] === trigger,
    );

export enum QueryLanguage {
    SEMANTIC = 'semantic',
    SQL = 'sql',
}







export const SQL_LANGUAGE_REQUEST_PARAMETER_KEYS = [
    'sql',
    'savedSqlUuid',
    'slug',
] as const;






export enum QueryHistoryWindow {
    LAST_FEW_MINUTES = 'lastFewMinutes',
    LAST_HOUR = 'lastHour',
    LAST_24_HOURS = 'last24Hours',
    LAST_7_DAYS = 'last7Days',
    LAST_30_DAYS = 'last30Days',
}


export const QUERY_HISTORY_WINDOW_MINUTES: Record<QueryHistoryWindow, number> =
    {
        [QueryHistoryWindow.LAST_FEW_MINUTES]: 5,
        [QueryHistoryWindow.LAST_HOUR]: 60,
        [QueryHistoryWindow.LAST_24_HOURS]: 60 * 24,
        [QueryHistoryWindow.LAST_7_DAYS]: 60 * 24 * 7,
        [QueryHistoryWindow.LAST_30_DAYS]: 60 * 24 * 30,
    };

export const QUERY_HISTORY_WINDOWS_ORDERED: QueryHistoryWindow[] = [
    QueryHistoryWindow.LAST_FEW_MINUTES,
    QueryHistoryWindow.LAST_HOUR,
    QueryHistoryWindow.LAST_24_HOURS,
    QueryHistoryWindow.LAST_7_DAYS,
    QueryHistoryWindow.LAST_30_DAYS,
];

export enum QueryHistorySortBy {
    CREATED_AT = 'createdAt',
    RUNTIME = 'runtime',
}

export type QueryHistoryListFilters = {
    trigger?: QueryTrigger;
    language?: QueryLanguage;
    statuses?: QueryHistoryStatus[];

    search?: string;

    window?: QueryHistoryWindow;
    sortBy?: QueryHistorySortBy;
};






export type QueryHistoryListItem = {
    queryUuid: string;
    createdAt: Date;
    projectUuid: string | null;
    context: QueryExecutionContext;
    trigger: QueryTrigger;
    language: QueryLanguage;
    status: QueryHistoryStatus;

    title: string;

    subline: string;
    error: string | null;
    exploreName: string | null;

    metricQuery: MetricQuery | null;

    requestParameters: ExecuteAsyncQueryRequestParams;
    chartName: string | null;
    chartUuid: string | null;
    savedSqlUuid: string | null;
    dashboardName: string | null;
    dashboardUuid: string | null;
    compiledSql: string;
    totalRowCount: number | null;
    warehouseExecutionTimeMs: number | null;

    cacheHit: boolean;
    resultsExpiresAt: Date | null;
    processingStartedAt: Date | null;
    resultsUpdatedAt: Date | null;
    erroredAt: Date | null;
};

export type QueryHistoryCounts = {

    triggers: Record<QueryTrigger, number>;

    windows: Record<QueryHistoryWindow, number>;
    total: number;

    warehouseTimeMsLast7Days: number;
};

export type ApiQueryHistoryListResponse = ApiSuccess<{
    data: QueryHistoryListItem[];
    pagination?: KnexPaginateArgs & {
        totalPageCount: number;
        totalResults: number;
    };
    counts: QueryHistoryCounts;
}>;
