// @ts-nocheck
import {
    type AdditionalMetric,
    type ApiError,
    type Filters,
    type ItemsMap,
    type MergeJoinType,
    type MergeFieldOrigins,
    type MergeQuery,
    type MergeQueryError,
    type MergeTableCalculation,
    type MetricQuery,
    type ParametersValuesMap,
    type SavedChartDAO,
} from '@lightdash/common';
import { createContext } from 'react';
import { type InfiniteQueryResults } from '../../../hooks/useQueryResults';

export type MergeEditorSource = {

    id: string;

    name?: string;
    exploreName: string | null;
    dimensions: string[];
    metrics: string[];
    filters: Filters;

    additionalMetrics?: MetricQuery['additionalMetrics'];
    customDimensions?: MetricQuery['customDimensions'];
};

export type MergeFocus =
    | { kind: 'source'; sourceId: string }
    | { kind: 'join' };


export type MergeJoinPart = {

    name?: string;
    fieldIdBySourceId: Record<string, string | null>;
};








export type MergeResults = {
    queryUuid: string;

    mergeQuery: MergeQuery;
    fields: ItemsMap;
    metricQuery: MetricQuery;

    columnOrder: string[];
    fieldOrigins: MergeFieldOrigins;

    usedParametersValues: ParametersValuesMap;
    results: InfiniteQueryResults;

    unpivotedResults: InfiniteQueryResults | null;
};

export type MergeContextValue = {

    isMerging: boolean;

    readOnly: boolean;






    wasRestored: boolean;

    refuseRestoredRun: () => void;

    run: (
        mergeQuery: MergeQuery,
        parameters?: ParametersValuesMap,
        savedChart?: Pick<SavedChartDAO, 'chartConfig' | 'pivotConfig'>,
    ) => void;
    getDownloadQueryUuid: (
        limit: number | null,
        exportPivotedResults?: boolean,
    ) => Promise<string>;
    isRunning: boolean;

    runErrors: MergeQueryError[];

    runError: ApiError | null;

    unpivotedRunErrors: MergeQueryError[];

    unpivotedRunError: ApiError | null;

    parameterReferences: string[];

    mergeResults: MergeResults | null;






    replacesQuery: boolean;

    lastRunMergeQuery: MergeQuery | null;
    focus: MergeFocus;

    additionalSources: MergeEditorSource[];

    primarySourceName: string | null;
    joinParts: MergeJoinPart[];
    joinType: MergeJoinType;

    repeatValuesSourceIds: string[];

    tableCalculations: MergeTableCalculation[];
    addSource: (sourceId: string, initialFocus?: MergeFocus) => void;
    removeSource: (sourceId: string) => void;
    setFocus: (focus: MergeFocus) => void;
    setSourceExplore: (sourceId: string, exploreName: string | null) => void;
    toggleSourceField: (
        sourceId: string,
        fieldId: string,
        isDimension: boolean,
    ) => void;
    setJoinField: (
        index: number,
        sourceId: string,
        fieldId: string | null,
    ) => void;
    addJoinPart: () => void;
    removeJoinPart: (index: number) => void;
    setJoinType: (joinType: MergeJoinType) => void;
    setRepeatValues: (sourceId: string, repeatValues: boolean) => void;
    setSourceFilters: (sourceId: string, filters: Filters) => void;
    addSourceAdditionalMetric: (
        sourceId: string,
        metric: AdditionalMetric,
    ) => void;
    addTableCalculation: (calculation: MergeTableCalculation) => void;
    updateTableCalculation: (
        oldName: string,
        calculation: MergeTableCalculation,
    ) => void;
    removeTableCalculation: (name: string) => void;
};

export const MergeContext = createContext<MergeContextValue | undefined>(
    undefined,
);
