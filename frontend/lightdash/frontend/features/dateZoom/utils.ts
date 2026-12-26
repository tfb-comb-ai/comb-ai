// @ts-nocheck
import {
    isStandardDateGranularity,
    type DateGranularity,
    type UiStringResolver,
} from '@lightdash/common';







export const getGranularityLabel = (
    granularity: DateGranularity | string,
    customLabels?: Record<string, string>,
    getUiString?: UiStringResolver,
): string => {
    if (customLabels && granularity in customLabels) {
        return customLabels[granularity];
    }
    if (isStandardDateGranularity(granularity)) {
        return getUiString
            ? getUiString(`dateZoom.granularities.${granularity}`)
            : granularity;
    }
    return granularity
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
};





export const getDateZoomSummaryLabel = (
    granularity: DateGranularity | string | undefined,
    getUiString: UiStringResolver,
): string => {
    if (!granularity) return getUiString('filters.summary.default');
    return isStandardDateGranularity(granularity)
        ? getUiString(`dateZoom.granularities.${granularity}`)
        : granularity;
};
