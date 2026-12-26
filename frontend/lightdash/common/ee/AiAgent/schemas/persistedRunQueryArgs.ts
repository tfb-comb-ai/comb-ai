// @ts-nocheck
import {
    toolRunQueryExpressionResolvedArgsSchemaTransformed,
    type ToolRunQueryExpressionResolvedArgs,
} from './filterExpressions/resolvedArgs';
import {
    parsePersistedRunQueryArgs,
    type ToolRunQueryArgs,
    type ToolRunQueryArgsTransformed,
    type ToolRunQueryArgsV3,
} from './tools/toolRunQueryArgs';






export type PersistedRunQueryPayload =
    | ToolRunQueryArgs
    | ToolRunQueryExpressionResolvedArgs;

export type PersistedMergeRunQueryPayload =
    | ToolRunQueryArgsV3
    | ToolRunQueryExpressionResolvedArgs;






export const parsePersistedRunQueryPayload = (
    raw: unknown,
): ToolRunQueryArgsTransformed | null => {
    const existing = parsePersistedRunQueryArgs(raw);
    if (existing !== null) return existing;

    const resolved =
        toolRunQueryExpressionResolvedArgsSchemaTransformed.safeParse(raw);
    return resolved.success ? resolved.data : null;
};
