// @ts-nocheck
import {
    getCompatibleDashboardMetrics,
    getItemId,
    type AdditionalMetric,
} from '@lightdash/common';
import { useMemo } from 'react';
import { useContextSelector } from 'use-context-selector';
import DashboardContext from '../../providers/Dashboard/context';
import { useExplore } from '../useExplore';

const NO_REGISTRY: AdditionalMetric[] = [];







export const useDashboardCustomMetricSeed = (
    exploreName: string | undefined,
) => {
    const registry = useContextSelector(
        DashboardContext,
        (c) => c?.dashboardCustomMetrics ?? NO_REGISTRY,
    );
    const { data: explore, isInitialLoading } = useExplore(
        registry.length > 0 ? exploreName : undefined,
    );

    return useMemo(() => {
        const seededMetrics = getCompatibleDashboardMetrics(registry, explore);
        return {
            seededMetrics,
            dashboardMetricIds: new Set(seededMetrics.map(getItemId)),
            isLoading: registry.length > 0 && !!exploreName && isInitialLoading,
        };
    }, [registry, explore, exploreName, isInitialLoading]);
};
