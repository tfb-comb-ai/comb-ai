// @ts-nocheck
import {
    derivePivotConfigurationFromChart,
    getFieldsFromMetricQuery,
    type DateGranularity,
    type Explore,
    type FieldId,
    type MetricQuery,
    type ParametersValuesMap,
    type QueryExecutionContext,
    type SavedChartDAO,
    type UUID,
} from '@lightdash/common';
import { queryDataReady } from '@/lightdash/adapter/query-readiness'; // SHUZI-PATCH
import type { QueryResultsProps } from '../useQueryResults';







export function buildQueryArgs(options: {
    activeFields: Set<FieldId>;
    tableName: string | undefined;
    projectUuid: string | undefined;
    explore: Explore | undefined;
    computedMetricQuery: MetricQuery;
    parameters: ParametersValuesMap | undefined;
    isEditMode: boolean;
    viewModeQueryArgs?:
        | { chartUuid: string; context?: QueryExecutionContext }
        | { chartUuid: string; chartVersionUuid: string };
    dateZoomGranularity?: DateGranularity | string;
    minimal: boolean;
    usePreAggregateCache?: boolean;
    customSqlProvenanceChartUuid?: UUID;
    savedChart: Pick<SavedChartDAO, 'chartConfig' | 'pivotConfig'>;
}): QueryResultsProps | null {
    const {
        activeFields,
        tableName,
        projectUuid,
        explore,
        computedMetricQuery,
        parameters,
        isEditMode,
        viewModeQueryArgs,
        dateZoomGranularity,
        minimal,
    } = options;

    const hasFields = activeFields.size > 0;

    if (!tableName || !hasFields || !projectUuid || !explore) {
        return null;
    }
    if (!queryDataReady(explore)) return null; // SHUZI-PATCH

    const items = getFieldsFromMetricQuery(computedMetricQuery, explore);
    const pivotConfiguration = derivePivotConfigurationFromChart(
        options.savedChart,
        computedMetricQuery,
        items,
    );

    const pivotDimensions = options.savedChart.pivotConfig?.columns;




    const savedChartArgs = !isEditMode ? viewModeQueryArgs : undefined;

    return {
        projectUuid,
        tableId: tableName,
        query: {
            ...computedMetricQuery,
            pivotDimensions,
        },
        ...savedChartArgs,
        dateZoomGranularity,
        invalidateCache: savedChartArgs ? minimal : true,
        usePreAggregateCache: options.usePreAggregateCache,
        customSqlProvenanceChartUuid: options.customSqlProvenanceChartUuid,
        parameters: parameters || {},
        pivotConfiguration,
    };
}
