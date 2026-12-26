// @ts-nocheck
import {
    type CreateSavedChartVersion,
    type SavedChart,
} from '@lightdash/common';
import {
    defaultQueryExecution,
    defaultState,
} from '../../../providers/Explorer/defaultState';
import {
    ExplorerSection,
    type ExplorerReduceState,
} from '../../../providers/Explorer/types';

interface BuildInitialStateOptions {
    savedChart?: SavedChart;
    isEditMode?: boolean;
    expandedSections?: ExplorerSection[];
    minimal?: boolean;
    initialState?: Partial<ExplorerReduceState>;
    defaultLimit?: number;




    unsavedChartVersionOverride?: CreateSavedChartVersion;
}




export const buildInitialExplorerState = ({
    savedChart,
    isEditMode = false,
    expandedSections = [ExplorerSection.VISUALIZATION],
    minimal = false,
    initialState: customInitialState,
    defaultLimit,
    unsavedChartVersionOverride,
}: BuildInitialStateOptions): ExplorerReduceState => {
    let stateToUse: ExplorerReduceState;

    if (customInitialState) {

        const baseState = {
            ...defaultState,
            ...customInitialState,
            isEditMode,
        };


        if (defaultLimit !== undefined && baseState.unsavedChartVersion) {
            stateToUse = {
                ...baseState,
                unsavedChartVersion: {
                    ...baseState.unsavedChartVersion,
                    metricQuery: {
                        ...baseState.unsavedChartVersion.metricQuery,
                        limit:
                            baseState.unsavedChartVersion.metricQuery.limit ||
                            defaultLimit,
                    },
                },
            };
        } else {
            stateToUse = baseState;
        }
    } else if (savedChart) {

        stateToUse = {
            ...defaultState,
            savedChart,
            isEditMode,
            isMinimal: minimal,
            parameterReferences: Object.keys(savedChart.parameters ?? {}),
            parameterDefinitions: {},
            expandedSections,
            unsavedChartVersion: unsavedChartVersionOverride ?? {
                tableName: savedChart.tableName,
                chartConfig: savedChart.chartConfig,
                metricQuery: savedChart.metricQuery,
                tableConfig: savedChart.tableConfig,
                pivotConfig: savedChart.pivotConfig,
                parameters: savedChart.parameters,
            },
            unsavedColorPaletteUuid: savedChart.colorPaletteUuid,
            modals: defaultState.modals,
            queryExecution: defaultQueryExecution,
        };
    } else {

        const baseDefaultState = {
            ...defaultState,
            isEditMode,
            isMinimal: minimal,
            expandedSections,
        };


        if (defaultLimit !== undefined) {
            stateToUse = {
                ...baseDefaultState,
                unsavedChartVersion: {
                    ...baseDefaultState.unsavedChartVersion,
                    metricQuery: {
                        ...baseDefaultState.unsavedChartVersion.metricQuery,
                        limit: defaultLimit,
                    },
                },
            };
        } else {
            stateToUse = baseDefaultState;
        }
    }


    stateToUse.cachedChartConfigs = {
        [stateToUse.unsavedChartVersion.chartConfig.type]: {
            chartConfig: stateToUse.unsavedChartVersion.chartConfig.config,
            pivotConfig: stateToUse.unsavedChartVersion.pivotConfig,
        },
    };

    return stateToUse;
};
