// @ts-nocheck
import { type QueryNodeId, type SourceQuery } from '../../types/querySources';






export type AiComposerChartArtifactConfig = {
    source: 'composer';
    schemaVersion: 1;

    queries: SourceQuery[];

    terminalNodeId: QueryNodeId;

    lastQueryUuid: string;
};

export const isAiComposerChartArtifactConfig = (
    config: unknown,
): config is AiComposerChartArtifactConfig =>
    typeof config === 'object' &&
    config !== null &&
    'source' in config &&
    config.source === 'composer' &&
    'schemaVersion' in config &&
    config.schemaVersion === 1 &&
    'queries' in config &&
    Array.isArray(config.queries) &&
    'terminalNodeId' in config &&
    typeof config.terminalNodeId === 'string' &&
    'lastQueryUuid' in config &&
    typeof config.lastQueryUuid === 'string';
