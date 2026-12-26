// @ts-nocheck
import { type MetricQuery } from '@lightdash/common';
import { type MergeResults } from '../context/context';






export const getChartQueryDimensions = (
    metricQuery: Pick<MetricQuery, 'dimensions'> | undefined,
    mergeResults: Pick<MergeResults, 'metricQuery'> | null,
): string[] =>
    mergeResults?.metricQuery.dimensions ?? metricQuery?.dimensions ?? [];
