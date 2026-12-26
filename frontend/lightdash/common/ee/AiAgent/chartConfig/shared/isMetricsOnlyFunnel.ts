// @ts-nocheck
import { type MetricQuery } from '../../../../types/metricQuery';



export const isMetricsOnlyFunnel = (
    metricQuery: Pick<MetricQuery, 'dimensions' | 'metrics'>,
): boolean =>
    metricQuery.dimensions.length === 0 && metricQuery.metrics.length >= 2;
