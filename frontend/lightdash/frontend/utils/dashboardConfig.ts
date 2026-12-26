// @ts-nocheck
import {
    isEmptyDateZoomConfig,
    pruneDateZoomConfig,
    type AdditionalMetric,
    type DashboardConfig,
    type DateGranularity,
    type DateZoomConfig,
} from '@lightdash/common';

type BuildDashboardConfigArgs = {
    existingConfig: DashboardConfig | undefined;
    isDateZoomDisabled: boolean;
    isAddFilterDisabled: boolean;
    pinnedParameters: string[];
    parameterOrder: string[];
    hasParameterOrderChanged: boolean;
    dateZoomGranularities: (DateGranularity | string)[];
    haveDateZoomGranularitiesChanged: boolean;
    defaultDateZoomGranularity: DateGranularity | string | undefined;
    hasDefaultDateZoomGranularityChanged: boolean;
    dateZoomConfig: DateZoomConfig;
    hasDateZoomConfigChanged: boolean;
    requiredFiltersNote: string | undefined;
    stagedCustomMetrics?: AdditionalMetric[];
};





export const buildDashboardConfig = ({
    existingConfig,
    isDateZoomDisabled,
    isAddFilterDisabled,
    pinnedParameters,
    parameterOrder,
    hasParameterOrderChanged,
    dateZoomGranularities,
    haveDateZoomGranularitiesChanged,
    defaultDateZoomGranularity,
    hasDefaultDateZoomGranularityChanged,
    dateZoomConfig,
    hasDateZoomConfigChanged,
    requiredFiltersNote,
    stagedCustomMetrics,
}: BuildDashboardConfigArgs): DashboardConfig => {


    const prunedDateZoomConfig = pruneDateZoomConfig(dateZoomConfig);
    const savedDateZoomConfig = hasDateZoomConfigChanged
        ? isEmptyDateZoomConfig(prunedDateZoomConfig)
            ? undefined
            : prunedDateZoomConfig
        : existingConfig?.dateZoomConfig;

    return {
        isDateZoomDisabled,
        isAddFilterDisabled,
        pinnedParameters,
        parameterOrder: hasParameterOrderChanged
            ? parameterOrder
            : existingConfig?.parameterOrder,
        dateZoomGranularities: haveDateZoomGranularitiesChanged
            ? dateZoomGranularities
            : existingConfig?.dateZoomGranularities,
        defaultDateZoomGranularity: hasDefaultDateZoomGranularityChanged
            ? defaultDateZoomGranularity
            : existingConfig?.defaultDateZoomGranularity,
        dateZoomConfig: savedDateZoomConfig,
        requiredFiltersNote: requiredFiltersNote || undefined,

        customMetrics: stagedCustomMetrics ?? existingConfig?.customMetrics,
    };
};
