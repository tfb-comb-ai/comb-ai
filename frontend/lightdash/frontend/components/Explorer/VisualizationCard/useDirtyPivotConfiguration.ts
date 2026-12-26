// @ts-nocheck
import {
    derivePivotConfigurationFromChart,
    getFieldsFromMetricQuery,
    type PivotConfiguration,
} from '@lightdash/common';
import { useMemo } from 'react';
import {
    selectUnsavedChartVersion,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { useExplore } from '../../../hooks/useExplore';
import { useExplorerResultsData } from './useExplorerResultsData';







export const useDirtyPivotConfiguration = ():
    | PivotConfiguration
    | undefined => {
    const unsavedChartVersion = useExplorerSelector(selectUnsavedChartVersion);
    const { data: explore } = useExplore(unsavedChartVersion.tableName);
    const { mergeResults, suppressPrimaryResults } = useExplorerResultsData();
    const visualizationMetricQuery = suppressPrimaryResults
        ? undefined
        : (mergeResults?.metricQuery ?? unsavedChartVersion.metricQuery);

    return useMemo(() => {
        const fields =
            mergeResults?.fields ??
            (explore
                ? getFieldsFromMetricQuery(
                      unsavedChartVersion.metricQuery,
                      explore,
                  )
                : undefined);

        return visualizationMetricQuery && fields
            ? derivePivotConfigurationFromChart(
                  unsavedChartVersion,
                  visualizationMetricQuery,
                  fields,
              )
            : undefined;
    }, [unsavedChartVersion, visualizationMetricQuery, mergeResults, explore]);
};
