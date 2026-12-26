// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getItemId,
    isCustomDimension,
    isField,
    isTableCalculation,
    type CustomDimension,
    type Dimension,
    type Metric,
    type SankeyNodeLayout,
    type TableCalculation,
} from '@lightdash/common';
import { Stack, Text, SegmentedControl } from '@mantine/core';
import { memo, useMemo, type FC } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { isSankeyVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';

export const ConfigTabs: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();

    const isSankey = isSankeyVisualizationConfig(visualizationConfig);

    const allDimensions = useMemo(
        () => (isSankey ? Object.values(visualizationConfig.dimensions) : []),
        [isSankey, visualizationConfig],
    );
    const numericFields = useMemo(
        () =>
            isSankey ? Object.values(visualizationConfig.numericFields) : [],
        [isSankey, visualizationConfig],
    );

    const sourceFieldId = isSankey
        ? visualizationConfig.chartConfig.sourceFieldId
        : null;
    const targetFieldId = isSankey
        ? visualizationConfig.chartConfig.targetFieldId
        : null;
    const metricFieldId = isSankey
        ? visualizationConfig.chartConfig.metricFieldId
        : null;

    const selectedSource = useMemo(() => {
        if (!sourceFieldId) return undefined;
        return allDimensions.find((d) => {
            if (isCustomDimension(d)) return d.id === sourceFieldId;
            if (isField(d)) return getItemId(d) === sourceFieldId;
            return false;
        });
    }, [sourceFieldId, allDimensions]);

    const selectedTarget = useMemo(() => {
        if (!targetFieldId) return undefined;
        return allDimensions.find((d) => {
            if (isCustomDimension(d)) return d.id === targetFieldId;
            if (isField(d)) return getItemId(d) === targetFieldId;
            return false;
        });
    }, [targetFieldId, allDimensions]);

    const selectedMetric = useMemo(() => {
        if (!metricFieldId) return undefined;
        return numericFields.find((f) => {
            if (isField(f)) return getItemId(f) === metricFieldId;
            if (isTableCalculation(f)) return f.name === metricFieldId;
            return false;
        });
    }, [metricFieldId, numericFields]);

    if (!isSankey) return null;

    const {
        onSourceFieldChange,
        onTargetFieldChange,
        onMetricFieldChange,
        nodeAlign,
        onNodeAlignChange,
        orient,
        onOrientChange,
        nodeLayout,
        onNodeLayoutChange,
        data,
    } = visualizationConfig.chartConfig;


    const effectiveLayout: SankeyNodeLayout =
        nodeLayout === 'merged' && data.hasCycle ? 'multi-step' : nodeLayout;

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
                                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_source_58267a45" /></Config.Heading>
                                    <FieldSelect<Dimension | CustomDimension>
                                        placeholder={shuziBiTranslate("lightdash:ui_select_source_dimension_344c2b14")}
                                        disabled={allDimensions.length === 0}
                                        item={selectedSource}
                                        items={allDimensions}
                                        onChange={(newField) => {
                                            if (newField && isField(newField))
                                                onSourceFieldChange(
                                                    getItemId(newField),
                                                );
                                            else if (
                                                newField &&
                                                isCustomDimension(newField)
                                            )
                                                onSourceFieldChange(
                                                    newField.id,
                                                );
                                            else onSourceFieldChange(null);
                                        }}
                                        hasGrouping
                                    />
                                </Config.Section>
                            </Config>
                            <Config>
                                <Config.Section>
                                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_target_41c32aca" /></Config.Heading>
                                    <FieldSelect<Dimension | CustomDimension>
                                        placeholder={shuziBiTranslate("lightdash:ui_select_target_dimension_6866caf6")}
                                        disabled={allDimensions.length === 0}
                                        item={selectedTarget}
                                        items={allDimensions}
                                        onChange={(newField) => {
                                            if (newField && isField(newField))
                                                onTargetFieldChange(
                                                    getItemId(newField),
                                                );
                                            else if (
                                                newField &&
                                                isCustomDimension(newField)
                                            )
                                                onTargetFieldChange(
                                                    newField.id,
                                                );
                                            else onTargetFieldChange(null);
                                        }}
                                        hasGrouping
                                    />
                                </Config.Section>
                            </Config>
                            <Config>
                                <Config.Section>
                                    <Config.Heading><ShuziBiText i18nKey="lightdash:native_filters_config_valueLabel" /></Config.Heading>
                                    <FieldSelect<Metric | TableCalculation>
                                        placeholder={shuziBiTranslate("lightdash:ui_select_metric_d2985939")}
                                        disabled={numericFields.length === 0}
                                        item={selectedMetric}
                                        items={numericFields}
                                        onChange={(newField) => {
                                            if (newField && isField(newField))
                                                onMetricFieldChange(
                                                    getItemId(newField),
                                                );
                                            else if (
                                                newField &&
                                                isTableCalculation(newField)
                                            )
                                                onMetricFieldChange(
                                                    newField.name,
                                                );
                                            else onMetricFieldChange(null);
                                        }}
                                        hasGrouping
                                    />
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
                                <Config.Section>
                                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_orientation_b01c4a81" /></Config.Heading>
                                    <SegmentedControl
                                        size="xs"
                                        value={orient}
                                        data={[
                                            {
                                                value: 'horizontal',
                                                label: shuziBiTranslate("lightdash:ui_horizontal_1c5e079e"),
                                            },
                                            {
                                                value: 'vertical',
                                                label: shuziBiTranslate("lightdash:ui_vertical_510016ca"),
                                            },
                                        ]}
                                        onChange={(value) =>
                                            onOrientChange(
                                                value as
                                                    | 'horizontal'
                                                    | 'vertical',
                                            )
                                        }
                                    />
                                </Config.Section>
                            </Config>
                            <Config>
                                <Config.Section>
                                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_node_layout_12945152" /></Config.Heading>
                                    <SegmentedControl
                                        size="xs"
                                        value={effectiveLayout}
                                        data={[
                                            {
                                                value: 'multi-step',
                                                label: shuziBiTranslate("lightdash:ui_multi_step_d9ceb737"),
                                            },
                                            {
                                                value: 'merged',
                                                label: shuziBiTranslate("lightdash:ui_merged_8d2dcf3d"),
                                                disabled: data.hasCycle,
                                            },
                                            {
                                                value: 'direct',
                                                label: shuziBiTranslate("lightdash:ui_direct_27bb1078"),
                                            },
                                        ]}
                                        onChange={(value) =>
                                            onNodeLayoutChange(
                                                value as SankeyNodeLayout,
                                            )
                                        }
                                    />
                                    {data.hasCycle && (
                                        <Text size="xs" c="dimmed" mt="xs"> <ShuziBiText i18nKey="lightdash:ui_merging_isn_t_available_for_flows_that_loop_back_on_themselves_b2ee604e" /> </Text>
                                    )}
                                </Config.Section>
                            </Config>
                            {effectiveLayout !== 'direct' && (
                                <Config>
                                    <Config.Section>
                                        <Config.Heading> <ShuziBiText i18nKey="lightdash:ui_node_alignment_fd57b0f2" /> </Config.Heading>
                                        <SegmentedControl
                                            size="xs"
                                            value={nodeAlign}
                                            data={[
                                                {
                                                    value: 'left',
                                                    label:
                                                        orient === 'vertical'
                                                            ? shuziBiTranslate("lightdash:ui_top_2694592a")
                                                            : shuziBiTranslate("lightdash:ui_left_da554856"),
                                                },
                                                {
                                                    value: 'right',
                                                    label:
                                                        orient === 'vertical'
                                                            ? shuziBiTranslate("lightdash:ui_bottom_8ef37792")
                                                            : shuziBiTranslate("lightdash:ui_right_750b5a10"),
                                                },
                                                {
                                                    value: 'justify',
                                                    label: shuziBiTranslate("lightdash:ui_justify_21af31f9"),
                                                },
                                            ]}
                                            onChange={(value) =>
                                                onNodeAlignChange(
                                                    value as
                                                        | 'left'
                                                        | 'right'
                                                        | 'justify',
                                                )
                                            }
                                        />
                                    </Config.Section>
                                </Config>
                            )}
                        </Stack>
                    ),
                },
            ]}
        />
    );
});
