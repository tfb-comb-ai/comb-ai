// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    PieChartLegendLabelMaxLengthDefault,
    PieChartLegendPositions,
    type PieChartLegendPosition,
} from '@lightdash/common';
import {
    Collapse,
    Group,
    SegmentedControl,
    Stack,
    Switch,
    TextInput,
} from '@mantine/core';
import React from 'react';
import { isPieVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';

export const Display: React.FC = () => {
    const { visualizationConfig } = useVisualizationContext();

    if (!isPieVisualizationConfig(visualizationConfig)) return null;

    const {
        showLegend,
        toggleShowLegend,
        legendPosition,
        legendPositionChange,
        legendMaxItemLength,
        legendMaxItemLengthChange,
    } = visualizationConfig.chartConfig;

    return (
        <Stack>
            <Config>
                <Group>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_show_legend_d5b1b328" /></Config.Heading>
                    <Switch
                        size="xs"
                        checked={showLegend}
                        onChange={toggleShowLegend}
                    />
                </Group>
            </Config>

            <Collapse expanded={showLegend}>
                <Stack gap="xs">
                    <Group gap="xs">
                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_orientation_b01c4a81" /></Config.Label>
                        <SegmentedControl
                            name="orient"
                            value={legendPosition}
                            onChange={(val: string) =>
                                legendPositionChange(
                                    val as PieChartLegendPosition,
                                )
                            }
                            data={Object.entries(PieChartLegendPositions).map(
                                ([position, label]) => ({
                                    label,
                                    value: position,
                                }),
                            )}
                        />
                    </Group>
                    <Group>
                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_label_max_length_243fea74" /></Config.Label>
                        <TextInput
                            size="xs"
                            type="number"
                            value={legendMaxItemLength}
                            placeholder={PieChartLegendLabelMaxLengthDefault.toString()}
                            onChange={(e) => {
                                const parsedNumber = Number.parseInt(
                                    e.target.value,
                                    10,
                                );
                                legendMaxItemLengthChange(
                                    !Number.isNaN(parsedNumber)
                                        ? parsedNumber
                                        : undefined,
                                );
                            }}
                        />
                    </Group>
                </Stack>
            </Collapse>
        </Stack>
    );
};
