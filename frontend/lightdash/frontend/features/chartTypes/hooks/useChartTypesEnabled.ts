// @ts-nocheck
import { FeatureFlags } from '@lightdash/common';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';






export const useChartTypesEnabled = () => {
    const dataAppsFlag = useServerFeatureFlag(FeatureFlags.EnableDataApps);
    const libraryFlag = useServerFeatureFlag(FeatureFlags.ChartTypeRegistry);
    return {
        isLoading: dataAppsFlag.isLoading || libraryFlag.isLoading,
        enabled:
            dataAppsFlag.data?.enabled === true ||
            libraryFlag.data?.enabled === true,
    };
};
