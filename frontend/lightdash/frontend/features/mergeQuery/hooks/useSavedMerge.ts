// @ts-nocheck
import {
    buildSavedMergeDefinition,
    type MergeQuery,
    type SavedMergeDefinition,
} from '@lightdash/common';
import { useMemo } from 'react';
import { PRIMARY_SOURCE_ID } from '../constants';
import { useMergeSetup } from './useMergeSetup';


export const toSavedMergeDefinition = (
    mergeQuery: MergeQuery,
    chartSourceId: string,
): SavedMergeDefinition =>
    buildSavedMergeDefinition({ mergeQuery, chartSourceId });


export const useSavedMerge = (): {
    merge: SavedMergeDefinition | null;
    isValid: boolean;
} => {
    const { isMerging, canRun, mergeQuery, sourceNames } = useMergeSetup();
    const chartSourceId = sourceNames.nameByHandle[PRIMARY_SOURCE_ID];

    return useMemo(() => {
        if (!isMerging) return { merge: null, isValid: true };
        if (!canRun || !mergeQuery) return { merge: null, isValid: false };
        return {
            merge: toSavedMergeDefinition(mergeQuery, chartSourceId),
            isValid: true,
        };
    }, [isMerging, canRun, mergeQuery, chartSourceId]);
};
