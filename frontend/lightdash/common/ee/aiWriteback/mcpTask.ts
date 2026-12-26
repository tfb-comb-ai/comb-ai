// @ts-nocheck
import assertUnreachable from '../../utils/assertUnreachable';
import { type McpTaskStatus } from '../mcp/tasks';
import { type AiWritebackRunStatus } from './types';


export const MCP_AI_WRITEBACK_TASK_POLL_INTERVAL_MS = 5000;









export const aiWritebackRunStatusToMcpTaskStatus = (
    status: AiWritebackRunStatus,
): McpTaskStatus => {
    switch (status) {
        case 'pending':
        case 'install':
        case 'sandbox':
        case 'clone':
        case 'agent':
        case 'commit':
        case 'push':
        case 'pull_request':
            return 'working';
        case 'ready':
        case 'error':
            return 'completed';
        case 'cancelled':
            return 'cancelled';
        default:
            return assertUnreachable(
                status,
                `Unknown AI writeback run status: ${status}`,
            );
    }
};


export const getAiWritebackTaskStatusMessage = (
    status: AiWritebackRunStatus,
): string => {
    switch (status) {
        case 'pending':
            return 'Queued — waiting to be picked up by a worker.';
        case 'install':
            return 'Installing tooling in the sandbox.';
        case 'sandbox':
            return 'Preparing the sandbox environment.';
        case 'clone':
            return 'Cloning the project repository.';
        case 'agent':
            return 'Running the coding agent against the dbt project.';
        case 'commit':
            return 'Committing the agent changes.';
        case 'push':
            return 'Pushing the branch to the repository.';
        case 'pull_request':
            return 'Opening the pull request.';
        case 'ready':
            return 'AI writeback finished.';
        case 'error':
            return 'AI writeback failed.';
        case 'cancelled':
            return 'AI writeback cancelled.';
        default:
            return assertUnreachable(
                status,
                `Unknown AI writeback run status: ${status}`,
            );
    }
};
