// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { DragDropContext, type DropResult } from '@hello-pangea/dnd';
import { Box, Checkbox, Stack, Switch, Tooltip } from '@mantine/core';
import { useCallback, useMemo, useState, type FC } from 'react';
import { isPivotRowValue } from '../../../hooks/tableVisualization/pivotRows';
import useToaster from '../../../hooks/toaster/useToaster';
import { isTableVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';
import { RowLimitControls } from '../common/RowLimitControls';
import { MAX_PIVOTS } from './constants';
import DroppableItemsList from './DroppableItemsList';
import { moveMetric } from '@/lightdash/adapter/table-column-order'; // SHUZI-PATCH
import { explorerActions } from '../../../features/explorer/store/explorerSlice'; // SHUZI-PATCH
import { useExplorerDispatch } from '../../../features/explorer/store/hooks'; // SHUZI-PATCH
import { TableDisplayEditor } from '@/lightdash/adapter/table-display-editor'; // SHUZI-PATCH

enum DroppableIds {
    COLUMNS = 'COLUMNS',
    ROWS = 'ROWS',
    METRICS = 'METRICS',
}

const GeneralSettings: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

const {
        resultsData,
        pivotDimensions,
        visualizationConfig,
        setPivotDimensions,
        columnOrder,
    } = useVisualizationContext();
    const [isDragging, setIsDragging] = useState<boolean>(false);
    const dispatch = useExplorerDispatch(); // SHUZI-PATCH
    const { showToastError } = useToaster();

    const { dimensions } = resultsData?.metricQuery || {
        dimensions: [] as string[],
    };

    const isTableConfig = isTableVisualizationConfig(visualizationConfig);

    const chartConfig = useMemo(() => {
        return isTableConfig ? visualizationConfig.chartConfig : undefined;
    }, [visualizationConfig, isTableConfig]);

    const {
        columns,
        rows,
        metrics,
    }: { columns: string[]; rows: string[]; metrics: string[] } =
        useMemo(() => {
            const columnFields = pivotDimensions ?? [];
            const rowsFields = chartConfig?.rowFieldIds ?? [];
            const metricsFields = (chartConfig?.selectedItemIds ?? [])
                .filter((id) => ![...columnFields, ...rowsFields].includes(id))
                .sort(
                    (a, b) => columnOrder.indexOf(a) - columnOrder.indexOf(b),
                );
            return {
                columns: columnFields,
                rows: rowsFields,
                metrics: metricsFields,
            };
        }, [pivotDimensions, chartConfig, columnOrder]);

    const handleToggleMetricsAsRows = useCallback(() => {
        if (!chartConfig) return;

        const {
            metricsAsRows,
            showRowCalculation,
            showColumnCalculation,
            setShowColumnCalculation,
            setShowRowCalculation,
            setMetricsAsRows,
        } = chartConfig;

        const newValue = !metricsAsRows;

        if (newValue) {
            setShowColumnCalculation(showColumnCalculation);
            setShowRowCalculation(showRowCalculation);
        } else {
            setShowColumnCalculation(showColumnCalculation);
            setShowRowCalculation(showRowCalculation);
        }

        setMetricsAsRows(newValue);
    }, [chartConfig]);

    const onDragEnd = useCallback(
        ({ source, destination }: DropResult) => {
            if (!chartConfig) return;

            setIsDragging(false);
            if (!destination) return;

            const sourceItems =
                source.droppableId === DroppableIds.COLUMNS
                    ? columns
                    : source.droppableId === DroppableIds.ROWS
                      ? rows
                      : metrics;
            const fieldId = sourceItems[source.index];
            const field = resultsData?.fields?.[fieldId];
            const isValueField = isPivotRowValue(field);

            if (source.droppableId !== destination.droppableId) {
                if (
                    destination.droppableId === DroppableIds.COLUMNS &&
                    source.droppableId === DroppableIds.ROWS &&
                    dimensions.includes(fieldId)
                ) {
                    if (columns.length >= MAX_PIVOTS) {
                        showToastError({
                            title: shuziBiTranslate("lightdash:ui_maximum_number_of_pivots_reached_a4666273"),
                        });
                        return;
                    }

                    setPivotDimensions([
                        ...columns.slice(0, destination.index),
                        fieldId,
                        ...columns.slice(destination.index),
                    ]);
                    chartConfig.setRowFieldIds?.(
                        rows.filter((key) => key !== fieldId),
                    );
                } else if (
                    destination.droppableId === DroppableIds.ROWS &&
                    source.droppableId === DroppableIds.COLUMNS
                ) {
                    const newPivotDimensions = columns.filter(
                        (key) => key !== fieldId,
                    );

                    if (
                        chartConfig.metricsAsRows &&
                        (!newPivotDimensions || newPivotDimensions.length === 0)
                    ) {
                        handleToggleMetricsAsRows();
                    }
                    setPivotDimensions(newPivotDimensions);
                    const newRowFields = [
                        ...rows.slice(0, destination.index),
                        fieldId,
                        ...rows.slice(destination.index),
                    ];
                    chartConfig.setRowFieldIds?.(
                        newPivotDimensions.length > 0
                            ? newRowFields
                            : newRowFields.filter((rowFieldId) =>
                                  dimensions.includes(rowFieldId),
                              ),
                    );
                } else if (
                    destination.droppableId === DroppableIds.ROWS &&
                    source.droppableId === DroppableIds.METRICS &&
                    isValueField
                ) {
                    chartConfig.setRowFieldIds?.([
                        ...rows.slice(0, destination.index),
                        fieldId,
                        ...rows.slice(destination.index),
                    ]);
                } else if (
                    destination.droppableId === DroppableIds.METRICS &&
                    source.droppableId === DroppableIds.ROWS &&
                    isValueField
                ) {
                    chartConfig.setRowFieldIds?.(
                        rows.filter((key) => key !== fieldId),
                    );
                }
            } else if (destination.droppableId === DroppableIds.COLUMNS) {

                const fieldId = columns[source.index];
                const columnsWithoutReorderField = columns.filter(
                    (key) => key !== fieldId,
                );
                setPivotDimensions([
                    ...columnsWithoutReorderField.slice(0, destination.index),
                    fieldId,
                    ...columnsWithoutReorderField.slice(destination.index),
                ]);
            } else if (destination.droppableId === DroppableIds.ROWS) {
                const rowsWithoutReorderField = rows.filter(
                    (key) => key !== fieldId,
                );
                chartConfig.setRowFieldIds?.([
                    ...rowsWithoutReorderField.slice(0, destination.index),
                    fieldId,
                    ...rowsWithoutReorderField.slice(destination.index),
                ]);
            } else if (destination.droppableId === DroppableIds.METRICS) {
                // SHUZI-PATCH
                dispatch(
                    explorerActions.setColumnOrder(
                        moveMetric(columnOrder, metrics, fieldId, destination.index),
                    ),
                );
            }
        },
        [
            columns,
            rows,
            metrics,
            chartConfig,
            setPivotDimensions,
            showToastError,
            handleToggleMetricsAsRows,
            dimensions,
            resultsData?.fields,
            columnOrder, // SHUZI-PATCH
            dispatch, // SHUZI-PATCH
        , shuziBiLocale],
    );

    if (!chartConfig) return null;

    const {
        isPivotTableEnabled,
        isColumnVisible,
        canUseSubtotals,
        hideRowNumbers,
        metricsAsRows,
        setHideRowNumbers,
        setShowColumnCalculation,
        setShowResultsTotal,
        setShowRowCalculation,
        setShowSubtotals,
        setShowSubtotalsExpanded,
        setShowRowGrouping,
        setShowTableNames,
        showColumnCalculation,
        showResultsTotal,
        showRowCalculation,
        showSubtotals,
        showSubtotalsExpanded,
        showRowGrouping,
        showTableNames,
        rowLimit,
        setRowLimit,
    } = chartConfig;
    const canUseMetricsAsRows =
        !!isPivotTableEnabled &&
        metrics.some(
            (fieldId) =>
                isColumnVisible(fieldId) &&
                isPivotRowValue(resultsData?.fields?.[fieldId]),
        );

    return (
        <Stack>
            <DragDropContext
                onDragStart={() => setIsDragging(true)}
                onDragEnd={onDragEnd}
            >
                <Config>
                    <Config.Section>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_columns_6373f92b" /></Config.Heading>
                        <DroppableItemsList
                            droppableId={DroppableIds.COLUMNS}
                            itemIds={columns}
                            isDragging={isDragging}
                            disableReorder={false}
                            placeholder={
                                'Drag dimensions into this area to pivot your table'
                            }
                        />

                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_rows_aab95b9f" /></Config.Heading>
                        <DroppableItemsList
                            droppableId={DroppableIds.ROWS}
                            itemIds={rows}
                            isDragging={isDragging}
                            disableReorder={false}
                            placeholder={
                                'Drag dimensions, metrics, or table calculations into this area'
                            }
                        />

                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_metrics_ed37937b" /></Config.Heading>
                        <DroppableItemsList
                            droppableId={DroppableIds.METRICS}
                            itemIds={metrics}
                            placeholder={
                                'Drag metrics or table calculations into this area'
                            }
                            // SHUZI-PATCH
                            draggableItemIds={undefined}
                            isDragging={isDragging}
                            disableReorder={false}
                            getColumnConfigurationProps={() => ({
                                syncFreezeWith: metricsAsRows
                                    ? metrics
                                    : undefined,
                                hideFreezeToggle:
                                    !!isPivotTableEnabled && !metricsAsRows,
                            })}
                        />
                    </Config.Section>
                </Config>
            </DragDropContext>

            <Config.Section>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_metric_layout_1382bbe1" /></Config.Heading>
                    <Tooltip
                        disabled={canUseMetricsAsRows}
                        label={
                            isPivotTableEnabled
                                ? 'Move a metric or table calculation back to Metrics to use this layout'
                                : 'To use metrics as rows, you need to move a dimension to "Columns"'
                        }
                        w={300}
                        position="top-start"
                    >
                        <Box>
                            <Switch
                                size="xs"
                                disabled={!canUseMetricsAsRows}
                                label={shuziBiTranslate("lightdash:ui_show_metrics_as_rows_3ad8966d")}
                                labelPosition="right"
                                checked={metricsAsRows}
                                onChange={() => handleToggleMetricsAsRows()}
                            />
                        </Box>
                    </Tooltip>
                </Config.Section>
            </Config.Section>

            <Config.Section>
                <Config.Heading><ShuziBiText i18nKey="lightdash:ui_display_c36c4b3f" /></Config.Heading>
                {/* SHUZI-PATCH */}
                <TableDisplayEditor fontSize={chartConfig.fontSize} onChange={chartConfig.setFontSize} />

                <Checkbox
                    size="xs"
                    label={shuziBiTranslate("lightdash:ui_show_table_names_ea5eae9c")}
                    checked={showTableNames}
                    onChange={() => {
                        setShowTableNames(!showTableNames);
                    }}
                />
                <Checkbox
                    size="xs"
                    label={shuziBiTranslate("lightdash:ui_show_row_numbers_8486495e")}
                    checked={!hideRowNumbers}
                    onChange={() => {
                        setHideRowNumbers(!hideRowNumbers);
                    }}
                />
            </Config.Section>

            {!isPivotTableEnabled && (
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_data_0dc15c5d" /></Config.Heading>
                    <RowLimitControls
                        rowLimit={rowLimit}
                        onRowLimitChange={setRowLimit}
                    />
                </Config.Section>
            )}

            <Config.Section>
                <Config.Heading><ShuziBiText i18nKey="lightdash:ui_results_501edd88" /></Config.Heading>
                {isPivotTableEnabled ? (
                    <Checkbox
                        size="xs"
                        label={shuziBiTranslate("lightdash:ui_show_row_totals_36ed730b")}
                        checked={showRowCalculation}
                        onChange={() => {
                            setShowRowCalculation(!showRowCalculation);
                        }}
                    />
                ) : null}
                <Checkbox
                    size="xs"
                    label={shuziBiTranslate("lightdash:ui_show_column_totals_49a8be82")}
                    checked={showColumnCalculation}
                    onChange={() => {
                        setShowColumnCalculation(!showColumnCalculation);
                    }}
                />
                <Checkbox
                    size="xs"
                    label={shuziBiTranslate("lightdash:ui_show_number_of_results_657ebcea")}
                    checked={showResultsTotal}
                    onChange={() => {
                        setShowResultsTotal(!showResultsTotal);
                    }}
                />
                <Tooltip
                    disabled={canUseSubtotals}
                    label={shuziBiTranslate("lightdash:template_af545f681cd8", {v0: String((isPivotTableEnabled ? 'un-pivoted' : ''))})}
                    w={300}
                    position="top-start"
                >
                    <Box>
                        <Checkbox
                            size="xs"
                            label={shuziBiTranslate("lightdash:ui_show_subtotals_0bc929f9")}
                            checked={canUseSubtotals && showSubtotals}
                            onChange={() => {
                                setShowSubtotals(!showSubtotals);
                            }}
                            disabled={!canUseSubtotals}
                        />
                    </Box>
                </Tooltip>
                <Checkbox
                    size="xs"
                    ml="lg"
                    label={shuziBiTranslate("lightdash:ui_expand_subtotals_by_default_dc3d7001")}
                    checked={showSubtotalsExpanded ?? false}
                    onChange={() => {
                        setShowSubtotalsExpanded(!showSubtotalsExpanded);
                    }}
                    disabled={!canUseSubtotals || !showSubtotals}
                />
                <Tooltip
                    disabled={
                        canUseSubtotals && !showSubtotals && !metricsAsRows
                    }
                    label={
                        showSubtotals
                            ? 'Row grouping is always on when subtotals are enabled.'
                            : metricsAsRows
                              ? 'Row grouping cannot be used with metrics as rows'
                              : shuziBiTranslate("lightdash:template_6c658b477d22", {v0: String((isPivotTableEnabled ? 'un-pivoted' : ''))})
                    }
                    w={300}
                    position="top-start"
                >
                    <Box>
                        <Checkbox
                            size="xs"
                            label={shuziBiTranslate("lightdash:ui_group_repeated_row_values_0c87e2e2")}
                            checked={
                                showSubtotals ||
                                (canUseSubtotals &&
                                    !metricsAsRows &&
                                    (showRowGrouping ?? false))
                            }
                            onChange={() => {
                                setShowRowGrouping(!showRowGrouping);
                            }}
                            disabled={
                                !canUseSubtotals ||
                                metricsAsRows ||
                                showSubtotals
                            }
                        />
                    </Box>
                </Tooltip>
            </Config.Section>
        </Stack>
    );
};

export default GeneralSettings;
