// @ts-nocheck
import { useQueryClient } from '@tanstack/react-query-v4';
import { useCallback } from 'react';
import { Limit } from '../components/ExportResults/types';
import {
    explorerActions,
    selectUnpivotedQueryArgs,
    useExplorerDispatch,
    useExplorerSelector,
} from '../features/explorer/store';
import { useExplorerQueryManager } from './useExplorerQueryManager';
import {
    executeQueryAndWaitForResults,
    useCancelQuery,
    type QueryResultsProps,
} from './useQueryResults';











export const useExplorerQuery = () => {

    const manager = useExplorerQueryManager();
    const { queryResults, validQueryArgs, unpivotedQueryResults } = manager;


    const dispatch = useExplorerDispatch();
    const queryClient = useQueryClient();

    const projectUuid = manager.projectUuid;
    const unpivotedQueryArgs = useExplorerSelector(selectUnpivotedQueryArgs);
    const unpivotedEnabled = !!unpivotedQueryArgs;


    const resetQueryResults = useCallback(() => {
        dispatch(explorerActions.resetQueryExecution());
        queryClient.removeQueries({
            queryKey: ['create-query'],
            exact: false,
        });
        queryClient.removeQueries({
            queryKey: ['calculate_total'],
            exact: false,
        });
        queryClient.removeQueries({
            queryKey: ['calculate_subtotals'],
            exact: false,
        });
    }, [queryClient, dispatch]);


    const fetchResults = useCallback(() => {
        resetQueryResults();
        dispatch(explorerActions.requestQueryExecution());
    }, [resetQueryResults, dispatch]);


    const getDownloadQueryUuid = useCallback(
        async (
            limit: number | null,
            exportPivotedResults: boolean = false,
            limitType?: Limit,
        ) => {


            const useTableQuery = limitType === Limit.TABLE;
            let queryUuid =
                !useTableQuery && unpivotedEnabled && !exportPivotedResults
                    ? unpivotedQueryResults.queryUuid
                    : queryResults.queryUuid;

            if (
                !useTableQuery &&
                (limitType !== undefined ||
                    limit === null ||
                    limit !== queryResults.totalResults)
            ) {
                const shouldPivot = exportPivotedResults;
                const queryArgsWithLimit: QueryResultsProps | null =
                    validQueryArgs
                        ? {
                              ...validQueryArgs,
                              csvLimit: limit,
                              pivotResults: shouldPivot,
                              pivotConfiguration: shouldPivot
                                  ? validQueryArgs.pivotConfiguration
                                  : undefined,
                          }
                        : null;
                const downloadQuery =
                    await executeQueryAndWaitForResults(queryArgsWithLimit);
                queryUuid = downloadQuery.queryUuid;
            }
            if (!queryUuid) {
                throw new Error(`Missing query uuid`);
            }
            return queryUuid;
        },
        [
            unpivotedEnabled,
            unpivotedQueryResults.queryUuid,
            queryResults.queryUuid,
            queryResults.totalResults,
            validQueryArgs,
        ],
    );


    const { mutate: cancelQueryMutation } = useCancelQuery(
        projectUuid,
        queryResults.queryUuid,
    );
    const cancelQuery = useCallback(() => {
        void queryClient.cancelQueries({
            queryKey: ['create-query'],
            exact: false,
        });
        if (queryResults.queryUuid) {
            cancelQueryMutation();
        }
    }, [queryClient, queryResults.queryUuid, cancelQueryMutation]);

    return {
        unpivotedEnabled,


        ...manager,


        fetchResults,
        resetQueryResults,
        getDownloadQueryUuid,
        cancelQuery,
    };
};
