// @ts-nocheck
import type {
    ItemsMap,
    ParametersValuesMap,
    PivotData,
    ReadyQueryResultsPage,
    ResultRow,
} from '@lightdash/common';
import { createWorkerFactory, useWorker } from '@shopify/react-web-worker';
import { useEffect, useMemo, useRef, useState } from 'react';

const createWorker = createWorkerFactory(
    () => import('@lightdash/common/src/pivot/pivotQueryResults'),
);

type UsePivotTableDataArgs = {
    enabled: boolean;
    rows: ResultRow[];
    pivotDetails: ReadyQueryResultsPage['pivotDetails'] | undefined;
    columnOrder: string[];
    getField: (fieldId: string) => ItemsMap[string] | undefined;
    getFieldLabel: (fieldId: string | null | undefined) => string | undefined;
    columnLimit?: number;
    parameters?: ParametersValuesMap;

    hiddenDimensionFieldIds?: string[];

    hiddenMetricFieldIds?: string[];
};

type PivotTableDataState = {
    isLoading: boolean;
    data: PivotData | undefined;
    error: Error | undefined;
};










export function usePivotTableData({
    enabled,
    rows,
    pivotDetails,
    columnOrder,
    getField,
    getFieldLabel,
    columnLimit,
    parameters,
    hiddenDimensionFieldIds,
    hiddenMetricFieldIds,
}: UsePivotTableDataArgs): PivotTableDataState {
    const worker = useWorker(createWorker);
    const [state, setState] = useState<PivotTableDataState>({
        isLoading: false,
        data: undefined,
        error: undefined,
    });


    const requestIdRef = useRef(0);


    const workerInput = useMemo(() => {
        if (!enabled || !pivotDetails || rows.length === 0) {
            return null;
        }
        return {
            rows,
            pivotDetails,
            pivotConfig: {
                metricsAsRows: false,
                columnTotals: false,
                rowTotals: false,
                hiddenMetricFieldIds: hiddenMetricFieldIds ?? [],
                hiddenDimensionFieldIds: hiddenDimensionFieldIds ?? [],
                columnOrder,
            },
            getField,
            getFieldLabel,
            groupedSubtotals: undefined,
            columnLimit,
            parameters,
        };
    }, [
        enabled,
        rows,
        pivotDetails,
        columnOrder,
        getField,
        getFieldLabel,
        columnLimit,
        parameters,
        hiddenDimensionFieldIds,
        hiddenMetricFieldIds,
    ]);

    useEffect(() => {

        if (!workerInput) {
            setState({
                isLoading: false,
                data: undefined,
                error: undefined,
            });
            return;
        }


        const currentRequestId = ++requestIdRef.current;

        setState((prev) => ({
            ...prev,
            isLoading: true,
            error: undefined,
        }));

        worker
            .convertSqlPivotedRowsToPivotData(workerInput)
            .then((data) => {

                if (currentRequestId === requestIdRef.current) {
                    setState({
                        isLoading: false,
                        data,
                        error: undefined,
                    });
                }
            })
            .catch((e) => {

                if (currentRequestId === requestIdRef.current) {
                    setState({
                        isLoading: false,
                        data: undefined,
                        error: e instanceof Error ? e : new Error(String(e)),
                    });
                }
            });
    }, [worker, workerInput]);

    return state;
}
