// @ts-nocheck
import type { ApiSuccess } from '../../types/api/success';
import type { UUID } from '../../types/api/uuid';
import type { TraceTaskBase } from '../../types/scheduler';


export type DataAppAutoAnalysis = 'inherit' | 'on' | 'off';

const DATA_APP_AUTO_ANALYSIS: ReadonlySet<string> = new Set([
    'inherit',
    'on',
    'off',
]);

export const isDataAppAutoAnalysis = (
    value: unknown,
): value is DataAppAutoAnalysis =>
    typeof value === 'string' && DATA_APP_AUTO_ANALYSIS.has(value);


export const normalizeDataAppAutoAnalysis = (
    value: unknown,
): DataAppAutoAnalysis => (isDataAppAutoAnalysis(value) ? value : 'inherit');








export type DataAppAnalysisLimits = {
    investigateMaxSteps: number;
    investigateMaxWarehouseQueries: number;
    dailyDetectCap: number | null;
    dailyInvestigateCap: number | null;
    dailyPromptCap: number | null;
};

export const DATA_APP_ANALYSIS_DEFAULT_LIMITS: DataAppAnalysisLimits = {
    investigateMaxSteps: 12,
    investigateMaxWarehouseQueries: 15,
    dailyDetectCap: 300,
    dailyInvestigateCap: 100,
    dailyPromptCap: 500,
};

export type DataAppAnalysisSource = {
    queryUuid: UUID;
    label: string | null;
};

export type DataAppAnomalySeverity = 'high' | 'medium' | 'positive' | 'info';






export type DataAppAnomaly = {

    id: string;
    severity: DataAppAnomalySeverity;
    text: string;
    queryUuid: string;
    fieldId: string;

    dimensionValues: Record<string, string>;
    expected: string | null;
    actual: string | null;
};

export type DataAppDetectResult = {
    headline: string;
    summary: string;
    anomalies: DataAppAnomaly[];

    limitations: string[];

    dataAsOf: string | null;
};

export type DataAppDetectRequest = {
    sources: DataAppAnalysisSource[];
    instructions?: string;

    force?: boolean;
};

export type DataAppLookupRequest = {
    sources: DataAppAnalysisSource[];
    instructions?: string;
};

export type DataAppAnalysis = DataAppDetectResult & {
    analysisId: string;
    appUuid: string;
    appVersion: number;
    sources: DataAppAnalysisSource[];
    generatedAt: Date;
};

export type ApiDataAppDetectResponse = ApiSuccess<DataAppAnalysis>;

export type DataAppInvestigateRequest = {
    anomalyId: string;
    agentUuid: string;
};





export type DataAppInvestigateResult = {
    explanation: string;
    anomaly: DataAppAnomaly;
    agentUuid: string;
    threadUuid: string;
    queriesRun: number;
    partial: boolean;
};

export type DataAppInvestigation = DataAppInvestigateResult & {
    investigationId: string;
    analysisId: string;
    appUuid: string;
    appVersion: number;
    generatedAt: Date;
};


export type DataAppInvestigateJobPayload = TraceTaskBase & {
    appUuid: string;
    analysisId: string;
    anomalyId: string;
    agentUuid: string;
};

export type ApiDataAppInvestigateResponse = ApiSuccess<{ jobId: string }>;





export type DataAppPromptRequest = {
    prompt: string;
    sources: DataAppAnalysisSource[];
    focus?: Record<string, string>;
};

export type DataAppPromptResult = {
    prompt: string;
    focus: Record<string, string> | null;
    text: string;
};

export type DataAppPromptAnswer = DataAppPromptResult & {
    promptId: string;
    appUuid: string;
    appVersion: number;
    sources: DataAppAnalysisSource[];
    generatedAt: Date;
};

export type ApiDataAppPromptResponse = ApiSuccess<DataAppPromptAnswer>;


export type DataAppAnalysisLookup = {
    analysis: DataAppAnalysis;
    investigations: DataAppInvestigation[];
};

export type ApiDataAppAnalysisLookupResponse =
    ApiSuccess<DataAppAnalysisLookup | null>;

export type DataAppAnalysisRecord =
    | ({ operation: 'detect' } & DataAppAnalysis)
    | ({ operation: 'investigate' } & DataAppInvestigation)
    | ({ operation: 'prompt' } & DataAppPromptAnswer);

export type ApiDataAppAnalysisResponse = ApiSuccess<DataAppAnalysisRecord>;


export type DataAppInsightInvestigation = {
    status: 'idle' | 'running' | 'ready' | 'error';
    explanation: string | null;
    partial: boolean;
    threadUuid: string | null;
    error: string | null;
};





export type DataAppInsightsPayload = {
    status: 'idle' | 'analysing' | 'ready' | 'error' | 'unavailable';
    analysisId: string | null;
    headline: string | null;
    summary: string | null;
    limitations: string[];
    dataAsOf: string | null;
    generatedAt: string | null;
    stale: boolean;
    canInvestigate: boolean;

    canContinue: boolean;
    error: string | null;
    anomalies: (DataAppAnomaly & {
        investigation: DataAppInsightInvestigation;
    })[];
};
