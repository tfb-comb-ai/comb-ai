// @ts-nocheck
import { type SavedChart } from '@lightdash/common';
import { getExplorerUrlFromCreateSavedChartVersion } from '../../../hooks/useExplorerRoute';
import { MERGE_URL_PARAM, serializeMergeState } from '../context/mergeUrlState';
import { restoreSavedMerge } from '../context/restoreSavedMerge';







export const getExploreFromHereUrl = (
    chart: SavedChart,
): { pathname: string; search: string } => {
    const url = getExplorerUrlFromCreateSavedChartVersion(
        chart.projectUuid,
        chart,
        true,
    );
    const restored = chart.merge ? restoreSavedMerge(chart.merge) : null;
    if (!restored) return url;
    const search = new URLSearchParams(url.search);
    search.set(MERGE_URL_PARAM, serializeMergeState(restored));
    return { pathname: url.pathname, search: search.toString() };
};
