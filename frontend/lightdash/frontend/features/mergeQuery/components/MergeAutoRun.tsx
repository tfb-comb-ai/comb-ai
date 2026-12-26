// @ts-nocheck
import { resolveMergeSorts, type SortField } from '@lightdash/common';
import { useEffect, useRef, type FC } from 'react';
import { useMergeSafe } from '../context/useMerge';
import { useMergeChangeSinceRun } from '../hooks/useMergeChangeSinceRun';
import { useMergeSetup } from '../hooks/useMergeSetup';

const sortsKey = (sorts: SortField[]) =>
    JSON.stringify(
        sorts.map(({ fieldId, descending }) => [fieldId, descending]),
    );













export const MergeAutoRun: FC = () => {
    const merge = useMergeSafe();
    const { canRun, handleRun, mergeQuery, setupStep, joinKeyErrors, fanOut } =
        useMergeSetup();
    const wasRestored = merge?.wasRestored ?? false;
    const isRunning = merge?.isRunning ?? false;
    const mergeResults = merge?.mergeResults ?? null;
    const refuseRestoredRun = merge?.refuseRestoredRun;

    const isRefused =
        mergeQuery !== null &&
        setupStep === null &&
        (joinKeyErrors.length > 0 || fanOut.length > 0);

    const hasAutoRun = useRef(false);
    useEffect(() => {
        if (!wasRestored || hasAutoRun.current || isRunning) return;
        if (mergeResults) return;
        if (isRefused) {
            refuseRestoredRun?.();
            return;
        }
        if (!canRun) return;
        hasAutoRun.current = true;
        handleRun();
    }, [
        wasRestored,
        canRun,
        isRunning,
        mergeResults,
        handleRun,
        isRefused,
        refuseRestoredRun,
    ]);




    const wantedSorts = mergeResults
        ? sortsKey(
              resolveMergeSorts(mergeQuery?.sorts, mergeResults.columnOrder),
          )
        : null;
    const ranSorts = mergeResults
        ? sortsKey(mergeResults.metricQuery.sorts)
        : null;
    useEffect(() => {
        if (wantedSorts === null || wantedSorts === ranSorts) return;
        if (isRunning || !canRun || isRefused) return;
        handleRun();
    }, [wantedSorts, ranSorts, isRunning, canRun, isRefused, handleRun]);





    const { sinceLastRun } = useMergeChangeSinceRun();
    useEffect(() => {
        if (sinceLastRun !== 'join' || !mergeResults) return;
        if (isRunning || !canRun || isRefused) return;
        handleRun();
    }, [sinceLastRun, mergeResults, isRunning, canRun, isRefused, handleRun]);

    return null;
};
