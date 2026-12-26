// @ts-nocheck
import { type MetricQuery } from '../../../../../types/metricQuery';
import { isMetricsOnlyFunnel } from '../../shared/isMetricsOnlyFunnel';
import { type AiAgentChartTypeOption } from '../types';




export const canRenderAsChart = (
    chartType: AiAgentChartTypeOption,
    metricQuery: MetricQuery,
): boolean => {
    switch (chartType) {
        case 'table':
            return true;
        case 'bar':
        case 'horizontal':
        case 'line':
        case 'scatter':

            return (
                metricQuery.dimensions.length > 0 &&
                metricQuery.metrics.length > 0
            );
        case 'pie':

            return (
                metricQuery.dimensions.length > 0 &&
                metricQuery.metrics.length > 0
            );
        case 'funnel':


            return (
                (metricQuery.dimensions.length > 0 &&
                    metricQuery.metrics.length > 0) ||
                isMetricsOnlyFunnel(metricQuery)
            );
        default:
            return false;
    }
};
