// @ts-nocheck
import { type EChartsOption } from 'echarts';
import type { ToolRunQueryArgsTransformed } from '../../schemas';
import type { AiResultType } from '../../types';
import { getRunQueryEchartsConfig } from './runQueryTool/getRunQueryEchartsConfig';
import { type GetPivotedResultsFn, type QueryResults } from './types';




export type SlackAiToolArgs = {
    type: AiResultType.QUERY_RESULT;
    tool: ToolRunQueryArgsTransformed;
};









export const getSlackAiEchartsConfig = async ({
    toolArgs,
    queryResults,
    getPivotedResults,
}: {
    toolArgs: SlackAiToolArgs;
    queryResults: QueryResults;
    getPivotedResults: GetPivotedResultsFn;
}): Promise<EChartsOption | null> => {

    if (queryResults.rows.length === 0) {
        return null;
    }

    return getRunQueryEchartsConfig(
        toolArgs.tool,
        queryResults,
        getPivotedResults,
    );
};
