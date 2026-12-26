// @ts-nocheck
import { z } from 'zod';








export const MCP_TASKS_EXTENSION_NAME = 'io.modelcontextprotocol/tasks';






export const MCP_CLIENT_CAPABILITIES_META_KEY =
    'io.modelcontextprotocol/clientCapabilities';

export const MCP_TASK_STATUSES = [
    'working',
    'input_required',
    'completed',
    'failed',
    'cancelled',
] as const;

export type McpTaskStatus = (typeof MCP_TASK_STATUSES)[number];

export const MCP_TASK_TERMINAL_STATUSES = [
    'completed',
    'failed',
    'cancelled',
] as const;

export const isMcpTaskStatusTerminal = (status: McpTaskStatus): boolean =>
    (MCP_TASK_TERMINAL_STATUSES as readonly string[]).includes(status);





export type McpTask = {
    taskId: string;
    status: McpTaskStatus;
    statusMessage?: string;
    createdAt: string;
    lastUpdatedAt: string;
    ttlMs: number | null;
    pollIntervalMs?: number;
};


export type McpTaskError = {
    code: number;
    message: string;
};






export type McpCreateTaskResult = McpTask & {
    resultType: 'task';
};






export type McpGetTaskResult = McpTask & {
    resultType: 'complete';
    result?: Record<string, unknown>;
    error?: McpTaskError;
};





export const MCP_ERROR_CODE_MISSING_REQUIRED_CAPABILITY = -32003;


export type McpCancelTaskResult = {
    resultType: 'complete';
};

const mcpClientCapabilitiesSchema = z.object({
    extensions: z.record(z.string(), z.unknown()).optional(),
});





export const clientSupportsMcpTasks = (meta: unknown): boolean => {
    if (typeof meta !== 'object' || meta === null) {
        return false;
    }
    const capabilities = (meta as Record<string, unknown>)[
        MCP_CLIENT_CAPABILITIES_META_KEY
    ];
    const parsed = mcpClientCapabilitiesSchema.safeParse(capabilities);
    if (!parsed.success || parsed.data.extensions === undefined) {
        return false;
    }
    return MCP_TASKS_EXTENSION_NAME in parsed.data.extensions;
};
