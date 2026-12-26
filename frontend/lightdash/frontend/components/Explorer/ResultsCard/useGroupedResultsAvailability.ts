// @ts-nocheck
import {
    selectChartConfig,
    selectPivotConfig,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { useMergeSafe } from '../../../features/mergeQuery/context/useMerge';
import { useExplorerQuery } from '../../../hooks/useExplorerQuery';
import useApp from '../../../providers/App/useApp';








export function useGroupedResultsAvailability() {
    const { health } = useApp();
    const pivotConfig = useExplorerSelector(selectPivotConfig);
    const chartConfig = useExplorerSelector(selectChartConfig);
    const { queryResults } = useExplorerQuery();
    const merge = useMergeSafe();
    const mergeResults = merge?.mergeResults;
    const activeResults = mergeResults?.results ?? queryResults;

    const hasPivotColumns = !!pivotConfig?.columns?.length;
    const isTableViz = chartConfig.type === 'table';
    const mergeIsPendingOrFailed =
        !!merge?.isMerging &&
        !mergeResults &&
        (merge.wasRestored ||
            merge.isRunning ||
            !!merge.runError ||
            merge.runErrors.length > 0);
    const hasNoResults =
        mergeIsPendingOrFailed || activeResults.rows.length === 0;


    const maxColumnLimit = health.data?.pivotTable?.maxColumnLimit;
    const totalColumnCount = activeResults.pivotDetails?.totalColumnCount;
    const exceedsColumnLimit =
        maxColumnLimit !== undefined &&
        totalColumnCount !== undefined &&
        totalColumnCount !== null &&
        totalColumnCount > maxColumnLimit;



    const isGroupedDisabled =
        !hasPivotColumns || isTableViz || exceedsColumnLimit || hasNoResults;


    const canShowGroupedResults = hasPivotColumns;

    return {

        hasPivotColumns,

        hasNoResults,

        isTableViz,

        exceedsColumnLimit,

        maxColumnLimit,

        isGroupedDisabled,

        canShowGroupedResults,

        pivotConfig,
    };
}
