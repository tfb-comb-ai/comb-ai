// @ts-nocheck
import { type AdditionalMetric, type SavedChart } from '@lightdash/common';
import { createContext, useContext } from 'react';

type ModalHostedValue = {

    isModalHosted: boolean;

    onChartSaved?: (chart: SavedChart) => void;

    dashboard?: { uuid: string; name: string };

    dashboardMetricIds?: Set<string>;

    onRegistryMetricEdited?: (metric: AdditionalMetric) => void;

    onRegistryMetricDeleted?: (metric: AdditionalMetric) => void;

    requestRegistryMetricDelete?: (metric: AdditionalMetric) => void;
};

export const ModalHostedContext = createContext<ModalHostedValue>({
    isModalHosted: false,
});

export const useIsModalHosted = (): boolean =>
    useContext(ModalHostedContext).isModalHosted;

export const useModalHostedChartSaved = ():
    | ((chart: SavedChart) => void)
    | undefined => useContext(ModalHostedContext).onChartSaved;

export const useModalHostedDashboard = ():
    | { uuid: string; name: string }
    | undefined => useContext(ModalHostedContext).dashboard;

export const useModalHostedDashboardMetricIds = (): Set<string> | undefined =>
    useContext(ModalHostedContext).dashboardMetricIds;

export const useModalHostedRegistryMetricEdited = ():
    | ((metric: AdditionalMetric) => void)
    | undefined => useContext(ModalHostedContext).onRegistryMetricEdited;

export const useRequestRegistryMetricDelete = ():
    | ((metric: AdditionalMetric) => void)
    | undefined => useContext(ModalHostedContext).requestRegistryMetricDelete;
