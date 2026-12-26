// @ts-nocheck
import snakeCase from 'lodash/snakeCase';
import { type ToolRuntime } from '../defineTool';
import { type ToolName } from '../visualizations';












export const toolNameFor = (
    canonicalName: ToolName,
    runtime: ToolRuntime,
): string => {
    if (runtime === 'agent') return canonicalName;
    return canonicalName === 'generateVisualization'
        ? 'render_chart'
        : snakeCase(canonicalName);
};
