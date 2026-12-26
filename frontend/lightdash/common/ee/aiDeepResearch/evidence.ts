// @ts-nocheck
import type { MetricQuery } from '../../types/metricQuery';
import {
    type AiDeepResearchChartConfig,
    type AiDeepResearchWorkerFindings,
} from './types';






export const AI_DEEP_RESEARCH_EVIDENCE_MAX_QUERIES = 15;
export const AI_DEEP_RESEARCH_EVIDENCE_MAX_ROWS = 20;

type AiDeepResearchEvidenceQueryBase = {
    queryUuid: string;
    title: string;
    description: string;

    rowCount: number;

    rowsCsv: string;
    truncated: boolean;

    warnings: string[];
};


export type AiDeepResearchEvidenceQuery =
    | (AiDeepResearchEvidenceQueryBase & {
          type: 'metric_query';
          dimensions: string[];
          metrics: string[];
          filters: MetricQuery['filters'];
          sorts: MetricQuery['sorts'];
          limit: number;
          timezone: string | null;

          chartable: boolean;

          visualizationType: AiDeepResearchChartConfig['defaultVizType'] | null;
      })
    | (AiDeepResearchEvidenceQueryBase & {
          type: 'sql_query';
          columns: string[];

          chartable: false;
          visualizationType: null;
      });





export type AiDeepResearchEvidencePack = {
    question: string;
    generatedAt: string;
    timezone: string;
    queries: AiDeepResearchEvidenceQuery[];
    workerFindings: AiDeepResearchWorkerFindings[];
};

export const isAiDeepResearchEvidencePackEmpty = (
    pack: AiDeepResearchEvidencePack,
): boolean => pack.queries.length === 0 && pack.workerFindings.length === 0;
