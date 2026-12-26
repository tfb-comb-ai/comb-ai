// @ts-nocheck
import { type MetricQuery } from '../../../../../../types/metricQuery';
import {
    ChartType,
    FunnelChartDataInput,
    type FunnelChartConfig,
} from '../../../../../../types/savedCharts';
import { type ToolRunQueryArgsTransformedBuiltinChart } from '../../../../schemas';
import { isMetricsOnlyFunnel } from '../../../shared/isMetricsOnlyFunnel';

export const getFunnelChartConfig = ({
    queryTool,
    metricQuery,
}: {
    queryTool: ToolRunQueryArgsTransformedBuiltinChart;
    metricQuery: MetricQuery;
}): FunnelChartConfig => {
    const { metrics } = metricQuery;
    const { chartConfig } = queryTool;




    const dataInput = isMetricsOnlyFunnel(metricQuery)
        ? FunnelChartDataInput.ROW
        : FunnelChartDataInput.COLUMN;

    return {
        type: ChartType.FUNNEL,
        config: {
            fieldId: (chartConfig?.yAxisMetrics?.[0] || metrics[0]) as string,
            dataInput,
        },
    };
};
