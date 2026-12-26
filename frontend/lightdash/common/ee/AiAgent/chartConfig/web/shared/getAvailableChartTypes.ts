// @ts-nocheck
import { type MetricQuery } from '../../../../../types/metricQuery';
import { isMetricsOnlyFunnel } from '../../shared/isMetricsOnlyFunnel';
import { type AiAgentChartTypeOption } from '../types';




export const getAvailableChartTypes = (
    metricQuery: MetricQuery,
): AiAgentChartTypeOption[] => {
    const types: AiAgentChartTypeOption[] = ['table'];

    if (metricQuery.metrics.length > 0 && metricQuery.dimensions.length > 0) {
        types.push('bar', 'horizontal', 'line', 'scatter', 'pie', 'funnel');
    } else if (isMetricsOnlyFunnel(metricQuery)) {

        types.push('funnel');
    }

    return types;
};
