// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    friendlyName,
    getItemId,
    isFilterableItem,
    isNumericItem,
    type FilterableItem,
} from '@lightdash/common';
import { ActionIcon, Box, Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconEye, IconEyeOff, IconInfoCircle } from '@tabler/icons-react';
import { useMemo, type FC } from 'react';
import MantineIcon from '../../common/MantineIcon';
import { isTableVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import ColorSelector from '../ColorSelector';
import { Config } from '../common/Config';

export const ColumnCellDisplay: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { itemsMap, resultsData, visualizationConfig, colorPalette } =
        useVisualizationContext();

    const chartConfig = useMemo(() => {
        if (!isTableVisualizationConfig(visualizationConfig)) return undefined;
        return visualizationConfig.chartConfig;
    }, [visualizationConfig]);

    const activeFields = useMemo(() => {
        if (!resultsData?.metricQuery) return new Set<string>();
        return new Set([
            ...resultsData.metricQuery.dimensions,
            ...resultsData.metricQuery.metrics,
            ...resultsData.metricQuery.tableCalculations.map((tc) => tc.name),
        ]);
    }, [resultsData]);

    const numericFields = useMemo<FilterableItem[]>(() => {
        if (!itemsMap) return [];
        return Object.values(itemsMap)
            .filter((field) => activeFields.has(getItemId(field)))
            .filter(
                (field) => isNumericItem(field) && isFilterableItem(field),
            ) as FilterableItem[];
    }, [itemsMap, activeFields]);

    if (!chartConfig) {
        return null;
    }

    if (numericFields.length === 0) {
        return (
            <Text c="dimmed" size="sm"> <ShuziBiText i18nKey="lightdash:ui_no_numeric_columns_available_for_bar_chart_display_0aa17537" /> </Text>
        );
    }

    return (
        <Config>
            <Config.Section>
                <Group gap="two">
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_bars_in_cells_d8f1a0d4" /></Config.Heading>
                    <Tooltip
                        label={shuziBiTranslate("lightdash:ui_display_numeric_values_as_bars_in_cells_9abc7c87")}
                        position="right"
                    >
                        <MantineIcon icon={IconInfoCircle} color="dimmed" />
                    </Tooltip>
                </Group>
                <Stack gap="xs">
                    {numericFields.map((field) => {
                        const fieldId = getItemId(field);
                        const isBarChart =
                            chartConfig.columnProperties[fieldId]
                                ?.displayStyle === 'bar';
                        const barColor =
                            chartConfig.columnProperties[fieldId]?.color ||
                            colorPalette[0];
                        const negativeColor =
                            chartConfig.columnProperties[fieldId]
                                ?.negativeColor;

                        const negativeBarColor = negativeColor || barColor;

                        const positiveColorSelector = (
                            <ColorSelector
                                color={barColor}
                                swatches={colorPalette}
                                ariaLabel="Select positive bar color"
                                onColorChange={(color) => {
                                    chartConfig.updateColumnProperty(fieldId, {
                                        color,
                                    });
                                }}
                            />
                        );

                        return (
                            <Group
                                key={fieldId}
                                gap="xs"
                                justify="space-between"
                            >
                                <Group gap="xs">
                                    {isBarChart ? (
                                        <>
                                            <Tooltip
                                                label={shuziBiTranslate("lightdash:ui_positive_values_0da5544b")}
                                                variant="xs"
                                                position="top"
                                            >
                                                <Box>
                                                    {positiveColorSelector}
                                                </Box>
                                            </Tooltip>
                                            <Tooltip
                                                label={shuziBiTranslate("lightdash:ui_negative_values_0431b358")}
                                                variant="xs"
                                                position="top"
                                            >
                                                <Box>
                                                    <ColorSelector
                                                        color={negativeBarColor}
                                                        swatches={colorPalette}
                                                        ariaLabel="Select negative bar color"
                                                        onColorChange={(
                                                            newColor,
                                                        ) => {
                                                            chartConfig.updateColumnProperty(
                                                                fieldId,
                                                                {
                                                                    negativeColor:
                                                                        newColor,
                                                                },
                                                            );
                                                        }}
                                                        onColorReset={
                                                            negativeColor
                                                                ? () => {
                                                                      chartConfig.updateColumnProperty(
                                                                          fieldId,
                                                                          {
                                                                              negativeColor:
                                                                                  undefined,
                                                                          },
                                                                      );
                                                                  }
                                                                : undefined
                                                        }
                                                        resetLabel="Match positive color"
                                                    />
                                                </Box>
                                            </Tooltip>
                                        </>
                                    ) : (
                                        positiveColorSelector
                                    )}
                                    <Text size="sm">
                                        {'label' in field
                                            ? field.label
                                            : friendlyName(field.name)}
                                    </Text>
                                </Group>
                                <ActionIcon
                                    onClick={() => {
                                        chartConfig.updateColumnProperty(
                                            fieldId,
                                            {
                                                displayStyle: isBarChart
                                                    ? 'text'
                                                    : 'bar',
                                            },
                                        );
                                    }}
                                    variant="light"
                                >
                                    <MantineIcon
                                        icon={isBarChart ? IconEye : IconEyeOff}
                                    />
                                </ActionIcon>
                            </Group>
                        );
                    })}
                </Stack>
            </Config.Section>
        </Config>
    );
};
