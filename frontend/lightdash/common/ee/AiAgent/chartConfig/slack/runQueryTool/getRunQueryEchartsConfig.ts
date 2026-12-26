// @ts-nocheck
import { type EChartsOption } from 'echarts';
import {
    isCustomChartTypeSlugChartConfig,
    type ToolRunQueryArgsTransformed,
} from '../../../schemas';
import { type GetPivotedResultsFn, type QueryResults } from '../types';
import { getBarChartEchartsConfig } from './viz/bar';
import { getFunnelChartEchartsConfig } from './viz/funnel';
import { getHorizontalBarChartEchartsConfig } from './viz/horizontalBar';
import { getLineChartEchartsConfig } from './viz/line';
import { getPieChartEchartsConfig } from './viz/pie';
import { getScatterChartEchartsConfig } from './viz/scatter';









export const getRunQueryEchartsConfig = async (
    queryTool: ToolRunQueryArgsTransformed,
    queryResults: QueryResults,
    getPivotedResults: GetPivotedResultsFn,
): Promise<EChartsOption | null> => {
    const { chartConfig } = queryTool;




    if (isCustomChartTypeSlugChartConfig(chartConfig)) {
        return Promise.resolve(null);
    }

    const chartType = chartConfig?.defaultVizType ?? 'table';


    if (chartType === 'table') {
        return Promise.resolve(null);
    }

    const builtinQueryTool = { ...queryTool, chartConfig };
    const { rows, fields: fieldsMap } = queryResults;


    if (rows.length === 0) {
        return Promise.resolve(null);
    }

    switch (chartType) {
        case 'bar':
            return getBarChartEchartsConfig(
                builtinQueryTool,
                rows,
                fieldsMap,
                getPivotedResults,
            );

        case 'horizontal':
            return getHorizontalBarChartEchartsConfig(
                builtinQueryTool,
                rows,
                fieldsMap,
                getPivotedResults,
            );

        case 'line':
            return getLineChartEchartsConfig(
                builtinQueryTool,
                rows,
                fieldsMap,
                getPivotedResults,
            );

        case 'scatter':
            return getScatterChartEchartsConfig(
                builtinQueryTool,
                rows,
                fieldsMap,
                getPivotedResults,
            );

        case 'pie':
            return getPieChartEchartsConfig(builtinQueryTool, rows);

        case 'funnel':
            return getFunnelChartEchartsConfig(
                builtinQueryTool,
                rows,
                fieldsMap,
            );

        default:
            return Promise.resolve(null);
    }
};
