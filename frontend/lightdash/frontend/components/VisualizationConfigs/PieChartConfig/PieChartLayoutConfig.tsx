// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getItemId,
    isCustomDimension,
    isDimension,
    isField,
    isMetric,
    isNumericItem,
    isTableCalculation,
    type CustomDimension,
    type Dimension,
    type Metric,
    type TableCalculation,
} from '@lightdash/common';
import { Box, Group, Stack, SegmentedControl, Tooltip } from '@mantine/core';
import { useMemo } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { isPieVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { AddButton } from '../common/AddButton';
import { Config } from '../common/Config';
import { useAddFieldsToQuery } from '../common/useAddFieldsToQuery';

export const Layout: React.FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap } = useVisualizationContext();
    const { addableItems, addFieldToQuery, isFieldPending } =
        useAddFieldsToQuery();

    const addableDimensions = useMemo(
        () =>
            addableItems.filter(
                (item): item is Dimension | CustomDimension =>
                    isDimension(item) || isCustomDimension(item),
            ),
        [addableItems],
    );

    const addableNumericMetrics = useMemo(
        () =>
            addableItems.filter(
                (item): item is Metric =>
                    isField(item) && isMetric(item) && isNumericItem(item),
            ),
        [addableItems],
    );

    if (!isPieVisualizationConfig(visualizationConfig)) return null;

    const numericMetrics = Object.values(visualizationConfig.numericMetrics);
    const dimensions = Object.values(visualizationConfig.dimensions);

    const {
        groupFieldIds,
        groupAdd,
        groupChange,
        groupRemove,

        metricId,
        selectedMetric,
        metricChange,

        isDonut,
        toggleDonut,
    } = visualizationConfig.chartConfig;

    const unusedAddableDimensions = addableDimensions.filter(
        (item) => !groupFieldIds.includes(getItemId(item)),
    );
    const hasAnyDimension =
        dimensions.length > 0 || addableDimensions.length > 0;
    const allDimensionsGrouped =
        groupFieldIds.length ===
        dimensions.length + unusedAddableDimensions.length;

    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Config.Group>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_groups_f7c13c46" /></Config.Heading>
                        <Tooltip
                            disabled={
                                !(!hasAnyDimension || allDimensionsGrouped)
                            }
                            label={
                                !hasAnyDimension
                                    ? 'You must select at least one dimension to create a pie chart'
                                    : allDimensionsGrouped
                                      ? 'All dimensions are already used as groups'
                                      : undefined
                            }
                        >
                            <AddButton
                                onClick={() => {
                                    const hasUnusedInQueryDimension =
                                        dimensions.some(
                                            (item) =>
                                                !groupFieldIds.includes(
                                                    getItemId(item),
                                                ),
                                        );
                                    if (hasUnusedInQueryDimension) {
                                        groupAdd();
                                        return;
                                    }
                                    const nextDimension =
                                        unusedAddableDimensions[0];
                                    if (!nextDimension) return;
                                    addFieldToQuery(nextDimension);
                                    groupAdd(getItemId(nextDimension));
                                }}
                                disabled={
                                    !hasAnyDimension || allDimensionsGrouped
                                }
                            />
                        </Tooltip>
                    </Config.Group>

                    {groupFieldIds.map((dimensionId, index) => {
                        if (!dimensionId) return null;

                        const dimension = itemsMap?.[dimensionId];

                        const selectedDimension =
                            isDimension(dimension) ||
                            isCustomDimension(dimension)
                                ? dimension
                                : addableDimensions.find(
                                      (item) => getItemId(item) === dimensionId,
                                  );
                        return (
                            <FieldSelect<CustomDimension | Dimension>
                                key={index}
                                disabled={!hasAnyDimension}
                                clearable={index !== 0}
                                placeholder={shuziBiTranslate("lightdash:ui_select_dimension_bb9ff289")}
                                item={selectedDimension}
                                items={dimensions}
                                addItems={addableDimensions}
                                loading={isFieldPending(dimensionId)}
                                inactiveItemIds={groupFieldIds
                                    .filter((id): id is string => !!id)
                                    .filter((id) => id !== dimensionId)}
                                onChange={(newField) => {
                                    if (!dimensionId) return;

                                    if (newField) {
                                        const newFieldId = getItemId(newField);
                                        if (newFieldId !== dimensionId) {
                                            if (
                                                !dimensions.some(
                                                    (item) =>
                                                        getItemId(item) ===
                                                        newFieldId,
                                                )
                                            ) {
                                                addFieldToQuery(newField);
                                            }
                                            groupChange(
                                                dimensionId,
                                                newFieldId,
                                            );
                                        }
                                    } else {
                                        groupRemove(dimensionId);
                                    }
                                }}
                                hasGrouping
                            />
                        );
                    })}
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_metric_807a2bd5" /></Config.Heading>

                    <Tooltip
                        disabled={
                            numericMetrics.length > 0 ||
                            addableNumericMetrics.length > 0
                        }
                        label={shuziBiTranslate("lightdash:ui_you_must_select_at_least_one_numeric_metric_to_create_a_pie_chart_19468376")}
                    >
                        <Box>
                            <FieldSelect<Metric | TableCalculation>
                                placeholder={shuziBiTranslate("lightdash:ui_select_metric_d2985939")}
                                disabled={
                                    numericMetrics.length === 0 &&
                                    addableNumericMetrics.length === 0
                                }
                                item={
                                    selectedMetric ??
                                    addableNumericMetrics.find(
                                        (item) => getItemId(item) === metricId,
                                    )
                                }
                                items={numericMetrics}
                                addItems={addableNumericMetrics}
                                loading={isFieldPending(metricId)}
                                onChange={(newField) => {
                                    if (
                                        newField &&
                                        !numericMetrics.some(
                                            (item) =>
                                                getItemId(item) ===
                                                getItemId(newField),
                                        )
                                    ) {
                                        addFieldToQuery(newField);
                                    }
                                    if (newField && isField(newField))
                                        metricChange(getItemId(newField));
                                    else if (
                                        newField &&
                                        isTableCalculation(newField)
                                    )
                                        metricChange(newField.name);
                                    else metricChange(null);
                                }}
                                hasGrouping
                            />
                        </Box>
                    </Tooltip>
                </Config.Section>
            </Config>

            <Group gap="xs">
                <Config.Label><ShuziBiText i18nKey="lightdash:ui_display_as_0a58fc41" /></Config.Label>
                <SegmentedControl
                    size="xs"
                    value={isDonut ? 'donut' : 'pie'}
                    data={[
                        { value: 'pie', label: shuziBiTranslate("lightdash:ui_pie_1a1ab29b") },
                        { value: 'donut', label: shuziBiTranslate("lightdash:ui_donut_4f7d307d") },
                    ]}
                    onChange={() => toggleDonut()}
                />
            </Group>
        </Stack>
    );
};
