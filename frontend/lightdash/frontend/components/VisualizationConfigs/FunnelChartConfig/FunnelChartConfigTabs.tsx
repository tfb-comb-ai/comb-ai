// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    FunnelChartDataInput,
    FunnelChartLabelPosition,
    FunnelChartLegendPosition,
    getGranularityMapFromItems,
    getItemId,
    isField,
    isTableCalculation,
    type Metric,
    type TableCalculation,
} from '@lightdash/common';
import {
    Box,
    Checkbox,
    Collapse,
    Group,
    Stack,
    SegmentedControl,
    Switch,
    Tooltip,
} from '@mantine/core';
import { memo, type FC } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { isFunnelVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { ColorPaletteSection } from '../common/ColorPaletteSection';
import { Config } from '../common/Config';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';
import { StepConfig } from './StepConfig';

export const ConfigTabs: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap } = useVisualizationContext();

    if (!isFunnelVisualizationConfig(visualizationConfig)) return null;

    const granularityFields = Object.keys(getGranularityMapFromItems(itemsMap));

    const numericFields = Object.values(visualizationConfig.numericFields);



    const {
        selectedField,
        onFieldChange,
        dataInput,
        setDataInput,
        labels,
        onLabelsChange,
        labelOverrides,
        onLabelOverridesChange,
        colorDefaults,
        colorOverrides,
        onColorOverridesChange,
        data,
        showLegend,
        toggleShowLegend,
        legendPosition,
        legendPositionChange,
    } = visualizationConfig.chartConfig;



    const orderedSteps =
        dataInput === FunnelChartDataInput.COLUMN
            ? data
            : [...data].sort((a, b) => b.value - a.value);

    return (
        <VisualizationConfigTabs
            tabs={[
                {
                    value: 'general',
                    label: shuziBiTranslate("lightdash:ui_general_01940fd6"),
                    panel: (
                        <Stack>
                            <Config>
                                <Config.Section>
                                    <Config.Heading> <ShuziBiText i18nKey="lightdash:ui_data_orientation_88a1ffe4" /> </Config.Heading>
                                    <Group gap="xs">
                                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_steps_are_20e48261" /></Config.Label>
                                        <SegmentedControl
                                            size="xs"
                                            value={dataInput}
                                            data={[
                                                {
                                                    value: FunnelChartDataInput.COLUMN,
                                                    label: shuziBiTranslate("lightdash:ui_rows_aab95b9f"),
                                                },
                                                {
                                                    value: FunnelChartDataInput.ROW,
                                                    label: shuziBiTranslate("lightdash:ui_columns_6373f92b"),
                                                },
                                            ]}
                                            onChange={(value) =>
                                                setDataInput(
                                                    value ===
                                                        FunnelChartDataInput.ROW
                                                        ? FunnelChartDataInput.ROW
                                                        : FunnelChartDataInput.COLUMN,
                                                )
                                            }
                                        />
                                    </Group>
                                </Config.Section>
                            </Config>
                            <Config>
                                {dataInput === FunnelChartDataInput.COLUMN && (
                                    <Config.Section>
                                        <Config.Heading> <ShuziBiText i18nKey="lightdash:ui_data_field_a0633503" /> </Config.Heading>

                                        <Tooltip
                                            disabled={
                                                numericFields &&
                                                numericFields.length > 0
                                            }
                                            label={shuziBiTranslate("lightdash:ui_you_must_select_at_least_one_numeric_metric_to_create_a_pie_chart_19468376")}
                                        >
                                            <Box>
                                                <FieldSelect<
                                                    Metric | TableCalculation
                                                >
                                                    placeholder={shuziBiTranslate("lightdash:ui_select_metric_d2985939")}
                                                    disabled={
                                                        numericFields.length ===
                                                        0
                                                    }
                                                    item={selectedField}
                                                    items={numericFields}
                                                    onChange={(newField) => {
                                                        if (
                                                            newField &&
                                                            isField(newField)
                                                        )
                                                            onFieldChange(
                                                                getItemId(
                                                                    newField,
                                                                ),
                                                            );
                                                        else if (
                                                            newField &&
                                                            isTableCalculation(
                                                                newField,
                                                            )
                                                        )
                                                            onFieldChange(
                                                                newField.name,
                                                            );
                                                        else
                                                            onFieldChange(null);
                                                    }}
                                                    hasGrouping
                                                />
                                            </Box>
                                        </Tooltip>
                                    </Config.Section>
                                )}
                            </Config>
                        </Stack>
                    ),
                },
                {
                    value: 'steps',
                    label: shuziBiTranslate("lightdash:ui_steps_f5e32576"),
                    panel: (
                        <Stack>
                            <ColorPaletteSection />
                            <Config>
                                <Config.Section>
                                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_labels_b27d0727" /></Config.Heading>

                                    <Group gap="xs" wrap="nowrap">
                                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_position_bf5a86a3" /></Config.Label>
                                        <SegmentedControl
                                            size="xs"
                                            value={labels?.position}
                                            data={[
                                                {
                                                    value: FunnelChartLabelPosition.LEFT,
                                                    label: shuziBiTranslate("lightdash:ui_left_da554856"),
                                                },

                                                {
                                                    value: FunnelChartLabelPosition.INSIDE,
                                                    label: shuziBiTranslate("lightdash:ui_inside_bd52f782"),
                                                },
                                                {
                                                    value: FunnelChartLabelPosition.RIGHT,
                                                    label: shuziBiTranslate("lightdash:ui_right_750b5a10"),
                                                },
                                                {
                                                    value: FunnelChartLabelPosition.HIDDEN,
                                                    label: shuziBiTranslate("lightdash:ui_hidden_8ff1ec8b"),
                                                },
                                            ]}
                                            onChange={(newPosition) =>
                                                onLabelsChange({
                                                    position:
                                                        newPosition as FunnelChartLabelPosition,
                                                })
                                            }
                                        />
                                    </Group>

                                    <Group gap="xs">
                                        <Checkbox
                                            size="xs"
                                            checked={labels?.showValue}
                                            onChange={(newValue) =>
                                                onLabelsChange({
                                                    showValue:
                                                        newValue.currentTarget
                                                            .checked,
                                                })
                                            }
                                            label={shuziBiTranslate("lightdash:ui_show_value_aaef802c")}
                                        />

                                        <Checkbox
                                            size="xs"
                                            checked={labels?.showPercentage}
                                            onChange={(newValue) =>
                                                onLabelsChange({
                                                    showPercentage:
                                                        newValue.currentTarget
                                                            .checked,
                                                })
                                            }
                                            label={shuziBiTranslate("lightdash:ui_show_percentage_78ffdc3c")}
                                        />
                                    </Group>
                                </Config.Section>
                            </Config>
                            <Config>
                                <Config.Section>
                                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_steps_f5e32576" /></Config.Heading>
                                    {orderedSteps.map((step) => {
                                        return (
                                            <StepConfig
                                                key={step.id}
                                                id={step.id}
                                                defaultColor={
                                                    colorDefaults[step.id]
                                                }
                                                defaultLabel={step.name}
                                                swatches={[]}
                                                color={colorOverrides[step.id]}
                                                label={labelOverrides[step.id]}
                                                granularityFields={
                                                    granularityFields
                                                }
                                                onColorChange={
                                                    onColorOverridesChange
                                                }
                                                onLabelChange={
                                                    onLabelOverridesChange
                                                }
                                            />
                                        );
                                    })}
                                </Config.Section>
                            </Config>
                        </Stack>
                    ),
                },
                {
                    value: 'display',
                    label: shuziBiTranslate("lightdash:ui_display_c36c4b3f"),
                    panel: (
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
                                <Group gap="xs">
                                    <Config.Label><ShuziBiText i18nKey="lightdash:ui_orientation_b01c4a81" /></Config.Label>
                                    <SegmentedControl
                                        size="xs"
                                        name="orient"
                                        value={legendPosition}
                                        onChange={(value) =>
                                            legendPositionChange(
                                                value as FunnelChartLegendPosition,
                                            )
                                        }
                                        data={[
                                            {
                                                value: FunnelChartLegendPosition.HORIZONTAL,
                                                label: shuziBiTranslate("lightdash:ui_horizontal_1c5e079e"),
                                            },
                                            {
                                                value: FunnelChartLegendPosition.VERTICAL,
                                                label: shuziBiTranslate("lightdash:ui_vertical_510016ca"),
                                            },
                                        ]}
                                    />
                                </Group>
                            </Collapse>
                        </Stack>
                    ),
                },
            ]}
        />
    );
});
