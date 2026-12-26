// @ts-nocheck
import { useCallback, useEffect, useState } from 'react';
import {
    useGetReadyQueryResults,
    useInfiniteQueryResults,
    type QueryResultsProps,
} from '../../hooks/useQueryResults';











export const useQueryExecutor = (
    queryArgs: QueryResultsProps | null,
    missingRequiredParameters: string[] | null,
    enabled: boolean = true,
    queryUuidHistoryProp?: string[],
    setQueryUuidHistoryProp?: (history: string[]) => void,
) => {
    const query = useGetReadyQueryResults(
        enabled ? queryArgs : null,
        enabled ? missingRequiredParameters : null,
    );


    const [internalQueryUuidHistory, setInternalQueryUuidHistory] = useState<
        string[]
    >([]);
    const queryUuidHistory =
        queryUuidHistoryProp !== undefined
            ? queryUuidHistoryProp
            : internalQueryUuidHistory;


    const setQueryUuidHistory = useCallback(
        (valueOrUpdater: string[] | ((prev: string[]) => string[])) => {
            if (setQueryUuidHistoryProp !== undefined) {


                const newValue =
                    typeof valueOrUpdater === 'function'
                        ? valueOrUpdater(queryUuidHistoryProp || [])
                        : valueOrUpdater;
                setQueryUuidHistoryProp(newValue);
            } else {

                setInternalQueryUuidHistory(valueOrUpdater);
            }
        },
        [setQueryUuidHistoryProp, queryUuidHistoryProp],
    );

    useEffect(() => {
        if (query.data) {

            setQueryUuidHistory((prev) => [...prev, query.data.queryUuid]);
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query.data]);

    const queryResults = useInfiniteQueryResults(
        queryArgs?.projectUuid,
        queryUuidHistory[queryUuidHistory.length - 1],
    );


    return [{ query, queryResults }, setQueryUuidHistory] as const;
};
