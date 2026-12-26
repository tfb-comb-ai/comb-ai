// @ts-nocheck
import { useMemo } from 'react';
import { useMergeSafe } from '../context/useMerge';
import {
    getMergeChangeSinceRun,
    type MergeChangeSinceRun,
} from '../utils/getMergeChangeSinceRun';
import { useMergeSetup } from './useMergeSetup';









export const useMergeChangeSinceRun = (): {
    sinceResults: MergeChangeSinceRun;
    sinceLastRun: MergeChangeSinceRun;
} => {
    const merge = useMergeSafe();
    const { mergeQuery } = useMergeSetup();
    const ranMergeQuery = merge?.mergeResults?.mergeQuery ?? null;
    const lastRunMergeQuery = merge?.lastRunMergeQuery ?? null;
    return useMemo(
        () => ({
            sinceResults:
                mergeQuery && ranMergeQuery
                    ? getMergeChangeSinceRun(ranMergeQuery, mergeQuery)
                    : 'none',
            sinceLastRun:
                mergeQuery && lastRunMergeQuery
                    ? getMergeChangeSinceRun(lastRunMergeQuery, mergeQuery)
                    : 'none',
        }),
        [mergeQuery, ranMergeQuery, lastRunMergeQuery],
    );
};
