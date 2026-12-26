// @ts-nocheck
import { useMemo } from 'react';
import { useMergeSafe } from '../../../features/mergeQuery/context/useMerge';
import { useExplorerQuery } from '../../../hooks/useExplorerQuery';





export const useExplorerResultsData = () => {
    const {
        query,
        queryResults,
        isLoading,
        getDownloadQueryUuid,
        validQueryArgs,
        missingRequiredParameters,
    } = useExplorerQuery();



    const merge = useMergeSafe();
    const mergeResults = merge?.mergeResults ?? null;


    const awaitingRestoredMerge =
        !!merge?.isMerging &&
        merge.wasRestored &&
        !mergeResults &&
        !merge.runError &&
        merge.runErrors.length === 0;
    const suppressPrimaryResults =
        awaitingRestoredMerge ||
        (!!merge?.isMerging &&
            !mergeResults &&
            (merge.isRunning ||
                !!merge.runError ||
                merge.runErrors.length > 0));
    const isLoadingQueryResults = mergeResults
        ? mergeResults.results.isFetchingRows
        : !!merge?.isRunning ||
          awaitingRestoredMerge ||
          isLoading ||
          queryResults.isFetchingRows;

    const resultsData = useMemo(() => {
        if (mergeResults) {
            return {
                ...mergeResults.results,
                metricQuery: mergeResults.metricQuery,
                fields: mergeResults.fields,
                resolvedTimezone: undefined,
                fieldOrigins: mergeResults.fieldOrigins,
            };
        }




        if (suppressPrimaryResults) {
            return {
                ...queryResults,
                rows: [],
                metricQuery: undefined,
                fields: undefined,
                resolvedTimezone: undefined,
            };
        }
        return {
            ...queryResults,
            metricQuery: query.data?.metricQuery,
            fields: query.data?.fields,
            resolvedTimezone: query.data?.resolvedTimezone ?? undefined,
        };
    }, [query.data, queryResults, mergeResults, suppressPrimaryResults]);

    return {
        query,
        queryResults,
        getDownloadQueryUuid,
        validQueryArgs,
        missingRequiredParameters,
        merge,
        mergeResults,
        suppressPrimaryResults,
        isLoadingQueryResults,
        resultsData,
    };
};

export type ExplorerResultsData = ReturnType<
    typeof useExplorerResultsData
>['resultsData'];
