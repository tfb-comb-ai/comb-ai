// @ts-nocheck
import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import {
    selectHasUnsavedChanges,
    selectSavedChart,
    selectUnsavedChartVersion,
    useExplorerSelector,
} from '../../features/explorer/store';
import { stringifyCreateSavedChartVersion } from '../../hooks/useExplorerRoute';


export const CREATE_SAVED_CHART_VERSION_SEARCH_PARAM =
    'create_saved_chart_version';







export const useDashboardChartEditorUrlSync = (): void => {
    const savedChart = useExplorerSelector(selectSavedChart);
    const unsavedChartVersion = useExplorerSelector(selectUnsavedChartVersion);
    const hasUnsavedChanges = useExplorerSelector(selectHasUnsavedChanges);
    const [searchParams, setSearchParams] = useSearchParams();

    const desiredValue = useMemo(
        () =>
            savedChart && hasUnsavedChanges
                ? stringifyCreateSavedChartVersion(unsavedChartVersion)
                : null,
        [savedChart, hasUnsavedChanges, unsavedChartVersion],
    );
    const currentValue = searchParams.get(
        CREATE_SAVED_CHART_VERSION_SEARCH_PARAM,
    );

    useEffect(() => {
        if (!savedChart) return;

        if (desiredValue === currentValue) return;
        setSearchParams(
            (params) => {
                if (desiredValue === null) {
                    params.delete(CREATE_SAVED_CHART_VERSION_SEARCH_PARAM);
                } else {
                    params.set(
                        CREATE_SAVED_CHART_VERSION_SEARCH_PARAM,
                        desiredValue,
                    );
                }
                return params;
            },
            { replace: true },
        );
    }, [savedChart, desiredValue, currentValue, setSearchParams]);
};
