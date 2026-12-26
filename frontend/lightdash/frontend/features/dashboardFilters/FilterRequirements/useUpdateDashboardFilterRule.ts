// @ts-nocheck
import { type DashboardFilterRule } from '@lightdash/common';
import { useCallback } from 'react';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';








export const useUpdateDashboardFilterRule = (options?: {
    isEditMode?: boolean;
}) => {
    const isEditMode = options?.isEditMode ?? true;
    const dashboardFilters = useDashboardContext((c) => c.dashboardFilters);
    const updateDimensionDashboardFilter = useDashboardContext(
        (c) => c.updateDimensionDashboardFilter,
    );
    const updateMetricDashboardFilter = useDashboardContext(
        (c) => c.updateMetricDashboardFilter,
    );

    return useCallback(
        (filterId: string, updates: Partial<DashboardFilterRule>) => {
            const dimensionIndex = dashboardFilters.dimensions.findIndex(
                (filterRule) => filterRule.id === filterId,
            );
            if (dimensionIndex >= 0) {
                updateDimensionDashboardFilter(
                    {
                        ...dashboardFilters.dimensions[dimensionIndex],
                        ...updates,
                    },
                    dimensionIndex,
                    false,
                    isEditMode,
                );
                return;
            }
            const metricIndex = dashboardFilters.metrics.findIndex(
                (filterRule) => filterRule.id === filterId,
            );
            if (metricIndex >= 0) {
                updateMetricDashboardFilter(
                    { ...dashboardFilters.metrics[metricIndex], ...updates },
                    metricIndex,
                    false,
                    isEditMode,
                );
            }
        },
        [
            dashboardFilters,
            isEditMode,
            updateDimensionDashboardFilter,
            updateMetricDashboardFilter,
        ],
    );
};
