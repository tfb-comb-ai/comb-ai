// @ts-nocheck
import {
    getErrorMessage,
    isApiError,
    QueryExecutionContext,
    QueryHistoryStatus,
    type ApiExecuteAsyncMetricQueryResults,
    type ExecuteAsyncSavedChartRequestParams,
    type ItemsMap,
    type ReadyQueryResultsPage,
    type ResultRow,
} from '@lightdash/common';
import { lightdashApi } from '../../../api';
import { pollForResults } from '../../queryRunner/executeQuery';


export const SAVED_CHART_PREVIEW_ROW_LIMIT = 500;

export type SavedChartPreviewQueryResult = {
    rows: ResultRow[];
    itemsMap: ItemsMap;
    pivotDetails: ReadyQueryResultsPage['pivotDetails'];
};







export const executeSavedChartPreviewQuery = async ({
    projectUuid,
    chartUuid,
}: {
    projectUuid: string;
    chartUuid: string;
}): Promise<SavedChartPreviewQueryResult> => {
    try {
        const query = await lightdashApi<ApiExecuteAsyncMetricQueryResults>({
            url: `/projects/${projectUuid}/query/chart`,
            version: 'v2',
            method: 'POST',
            body: JSON.stringify({
                context: QueryExecutionContext.DATA_APP_SAMPLE,
                chartUuid,
                limit: SAVED_CHART_PREVIEW_ROW_LIMIT,
                pivotResults: false,
            } satisfies ExecuteAsyncSavedChartRequestParams),
        });

        const results = await pollForResults(projectUuid, query.queryUuid);
        if (results.status !== QueryHistoryStatus.READY) {
            throw new Error(
                ('error' in results ? results.error : null) ??
                    'The saved chart query did not finish',
            );
        }

        return {
            rows: results.rows,
            itemsMap: query.fields,
            pivotDetails: results.pivotDetails,
        };
    } catch (error) {


        throw new Error(
            isApiError(error) ? error.error.message : getErrorMessage(error),
        );
    }
};
