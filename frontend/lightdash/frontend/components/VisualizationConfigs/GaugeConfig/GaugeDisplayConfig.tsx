// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getGranularityMapFromItems,
    getItemId,
    getItemLabelWithoutTableName,
} from '@lightdash/common';
import {
    Center,
    Checkbox,
    Group,
    SegmentedControl,
    Stack,
    Tooltip,
} from '@mantine/core';
import { memo, type FC } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { NumberInput } from '../../common/NumberInput';
import { isGaugeVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';
import { LabelEditor } from '../common/LabelEditor';
import GaugeSections from './GaugeSections';
import { GaugeValueMode } from './types';

export const GaugeDisplayConfig: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap } = useVisualizationContext();

    if (!isGaugeVisualizationConfig(visualizationConfig)) {
        return null;
    }

    const granularityFields = Object.keys(getGranularityMapFromItems(itemsMap));

    const {
        chartConfig: {
            selectedField: selectedFieldId,
            min,
            setMin,
            max,
            setMax,
            maxFieldId,
            setMaxFieldId,
            getField,
            showAxisLabels,
            setShowAxisLabels,
            customLabel,
            setCustomLabel,
            showPercentage,
            setShowPercentage,
            customPercentageLabel,
            setCustomPercentageLabel,
        },
        numericMetrics,
    } = visualizationConfig;

    const maxValueMode = maxFieldId
        ? GaugeValueMode.FIELD
        : GaugeValueMode.FIXED;
    const maxField = getField(maxFieldId);
    const selectedField = getField(selectedFieldId);

    const numericMetricsList = Object.values(numericMetrics ?? {});

    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_scale_2d870a80" /></Config.Heading>
                    <NumberInput
                        size="xs"
                        label={shuziBiTranslate("lightdash:ui_minimum_value_107a0d77")}
                        description={shuziBiTranslate("lightdash:ui_set_the_minimum_value_for_the_gauge_scale_4bcc00d6")}
                        value={min}
                        onNumberChange={(value) => setMin(value ?? 0)}
                        placeholder="0"
                        decimalScale={2}
                    />
                    <Group gap="xs" align="flex-end">
                        {maxValueMode === GaugeValueMode.FIXED ? (
                            <NumberInput
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_maximum_value_50357501")}
                                description={shuziBiTranslate("lightdash:ui_set_the_maximum_value_for_the_gauge_scale_60f6cb74")}
                                value={max}
                                onNumberChange={(value) => setMax(value ?? 0)}
                                placeholder="100"
                                decimalScale={2}
                                flex={1}
                            />
                        ) : (
                            <FieldSelect
                                label={shuziBiTranslate("lightdash:ui_maximum_value_50357501")}
                                description={shuziBiTranslate("lightdash:ui_select_a_field_to_use_as_the_maximum_value_11b1f6f5")}
                                item={maxField}
                                items={numericMetricsList}
                                onChange={(newValue) => {
                                    setMaxFieldId(
                                        newValue
                                            ? getItemId(newValue)
                                            : undefined,
                                    );
                                }}
                                hasGrouping
                                flex={1}
                            />
                        )}
                        <SegmentedControl
                            size="xs"
                            value={maxValueMode}
                            onChange={(value) => {
                                if (value === GaugeValueMode.FIXED) {

                                    setMaxFieldId(undefined);
                                } else {

                                    if (numericMetricsList.length > 0) {
                                        setMaxFieldId(
                                            getItemId(numericMetricsList[0]),
                                        );
                                    }
                                }
                            }}
                            data={[
                                {
                                    label: (
                                        <Tooltip label={shuziBiTranslate("lightdash:ui_set_the_maximum_value_407d2c21")}>
                                            <Center><ShuziBiText i18nKey="lightdash:native_filters_config_valueLabel" /></Center>
                                        </Tooltip>
                                    ),
                                    value: GaugeValueMode.FIXED,
                                },
                                {
                                    label: (
                                        <Tooltip label={shuziBiTranslate("lightdash:ui_select_a_field_to_use_as_the_maximum_value_11b1f6f5")}>
                                            <Center><ShuziBiText i18nKey="lightdash:ui_field_9a346a5c" /></Center>
                                        </Tooltip>
                                    ),
                                    value: GaugeValueMode.FIELD,
                                },
                            ]}
                        />
                    </Group>
                </Config.Section>
            </Config>
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_appearance_e5ee8140" /></Config.Heading>

                    <Checkbox
                        size="xs"
                        label={shuziBiTranslate("lightdash:ui_show_axis_labels_e817936a")}
                        description={shuziBiTranslate("lightdash:ui_display_axis_labels_and_tick_marks_8fb9497a")}
                        checked={showAxisLabels}
                        onChange={(event) =>
                            setShowAxisLabels(event.currentTarget.checked)
                        }
                    />

                    <Checkbox
                        size="xs"
                        label={shuziBiTranslate("lightdash:ui_show_as_percentage_1d789654")}
                        description={shuziBiTranslate("lightdash:ui_display_the_value_as_a_percentage_of_the_scale_b1c23148")}
                        checked={showPercentage}
                        onChange={(event) =>
                            setShowPercentage(event.currentTarget.checked)
                        }
                    />

                    {showPercentage && (
                        <LabelEditor
                            label={shuziBiTranslate("lightdash:ui_custom_percentage_label_bd8b8e31")}
                            description={shuziBiTranslate("lightdash:ui_add_a_custom_label_after_the_percentage_1c54d096")}
                            value={customPercentageLabel || ''}
                            onChange={(value) =>
                                setCustomPercentageLabel(value || undefined)
                            }
                            fields={granularityFields}
                            placeholder={shuziBiTranslate("lightdash:ui_e_g_completed_e3b998bc")}
                        />
                    )}

                    <LabelEditor
                        label={shuziBiTranslate("lightdash:ui_custom_label_2fefcc6d")}
                        description={shuziBiTranslate("lightdash:ui_override_the_default_field_label_96c4079e")}
                        value={customLabel || ''}
                        onChange={(value) => setCustomLabel(value || undefined)}
                        fields={granularityFields}
                        placeholder={
                            selectedField
                                ? getItemLabelWithoutTableName(selectedField)
                                : "e.g. 'Sales'"
                        }
                    />
                </Config.Section>
            </Config>
            <GaugeSections />
        </Stack>
    );
});
