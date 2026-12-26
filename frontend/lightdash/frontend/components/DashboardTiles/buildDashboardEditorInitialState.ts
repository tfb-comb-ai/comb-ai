// @ts-nocheck
import {
    ChartType,
    mergeDashboardCustomMetrics,
    type AdditionalMetric,
    type CreateSavedChartVersion,
    type SavedChart,
} from '@lightdash/common';
import { buildInitialExplorerState } from '../../features/explorer/store';
import { ExplorerSection } from '../../providers/Explorer/types';











export const buildDashboardEditorInitialState = ({
    exploreId,
    editChart,
    seededMetrics,
    unsavedChartVersionOverride,
}: {
    exploreId: string;
    editChart: SavedChart | undefined;
    seededMetrics: AdditionalMetric[];
    unsavedChartVersionOverride?: CreateSavedChartVersion;
}) => {
    const seededMetricQuery = editChart
        ? {
              ...editChart.metricQuery,
              additionalMetrics: mergeDashboardCustomMetrics(
                  editChart.metricQuery.additionalMetrics ?? [],
                  seededMetrics,
              ),
          }
        : undefined;
    return buildInitialExplorerState({
        isEditMode: true,
        initialState: {
            expandedSections: [
                ExplorerSection.FILTERS,
                ExplorerSection.VISUALIZATION,
                ExplorerSection.RESULTS,
            ],
            unsavedColorPaletteUuid: editChart?.colorPaletteUuid ?? null,
            savedChart:
                editChart && seededMetricQuery
                    ? { ...editChart, metricQuery: seededMetricQuery }
                    : editChart,
            unsavedChartVersion: unsavedChartVersionOverride ?? {
                tableName: exploreId,
                metricQuery: seededMetricQuery ?? {
                    exploreName: exploreId,
                    dimensions: [],
                    metrics: [],
                    filters: {},
                    sorts: [],
                    limit: 500,
                    tableCalculations: [],
                    additionalMetrics: seededMetrics,
                    timezone: undefined,
                },
                chartConfig: editChart?.chartConfig ?? {
                    type: ChartType.CARTESIAN,
                    config: {
                        layout: { xField: '', yField: [] },
                        eChartsConfig: { series: [] },
                    },
                },
                tableConfig: editChart?.tableConfig ?? {
                    columnOrder: [],
                },


                pivotConfig: editChart
                    ? editChart.pivotConfig
                    : { columns: [] },
            },
        },
        defaultLimit: 500,
    });
};
