// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getItemId,
    getItemLabelWithoutTableName,
    type GaugeSection,
} from '@lightdash/common';
import {
    Accordion,
    Center,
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
import ColorSelector from '../ColorSelector';
import { AccordionControl } from '../common/AccordionControl';
import { GaugeValueMode } from './types';

export type Props = {
    onClick: () => void;
    index: number;
    section: GaugeSection;
    onUpdate: (index: number, updatedSection: Partial<GaugeSection>) => void;
    onRemove: (index: number) => void;
};

const GaugeSectionComponent: FC<Props> = memo(
    ({ index, onClick, section, onUpdate, onRemove }) => {
const shuziBiLocale = shuziBiUseLocale();

        const { colorPalette, visualizationConfig } = useVisualizationContext();

        if (!isGaugeVisualizationConfig(visualizationConfig)) {
            return null;
        }

        const {
            chartConfig: { getField },
            numericMetrics,
        } = visualizationConfig;

        const minValueMode = section.minFieldId
            ? GaugeValueMode.FIELD
            : GaugeValueMode.FIXED;
        const maxValueMode = section.maxFieldId
            ? GaugeValueMode.FIELD
            : GaugeValueMode.FIXED;
        const minField = getField(section.minFieldId);
        const maxField = getField(section.maxFieldId);
        const numericMetricsList = Object.values(numericMetrics ?? {});

        const minLabel = minField
            ? getItemLabelWithoutTableName(minField)
            : section.min != null
              ? String(section.min)
              : undefined;
        const maxLabel = maxField
            ? getItemLabelWithoutTableName(maxField)
            : section.max != null
              ? String(section.max)
              : undefined;
        const description =
            minLabel !== undefined && maxLabel !== undefined
                ? `${minLabel} – ${maxLabel}`
                : undefined;

        return (
            <Accordion.Item value={`${index}`}>
                <AccordionControl
                    label={shuziBiTranslate("lightdash:template_5c654586fca2", {v0: String(index + 1)})}
                    description={description}
                    onControlClick={onClick}
                    onRemove={() => onRemove(index)}
                    extraControlElements={
                        <ColorSelector
                            color={section.color}
                            swatches={colorPalette}
                            onColorChange={(color) =>
                                onUpdate(index, { color })
                            }
                        />
                    }
                />
                <Accordion.Panel>
                    <Stack gap="md">
                        <Group gap="xs" align="flex-end">
                            {minValueMode === GaugeValueMode.FIXED ? (
                                <NumberInput
                                    size="xs"
                                    label={shuziBiTranslate("lightdash:native_filters_inputs_minValue")}
                                    description={shuziBiTranslate("lightdash:ui_set_the_minimum_value_for_the_section_2b3bdf51")}
                                    value={section.min}
                                    onChange={(value) =>
                                        onUpdate(index, { min: Number(value) })
                                    }
                                    flex={1}
                                    decimalScale={2}
                                />
                            ) : (
                                <FieldSelect
                                    label={shuziBiTranslate("lightdash:native_filters_inputs_minValue")}
                                    description={shuziBiTranslate("lightdash:ui_select_a_field_to_use_as_the_minimum_value_51fe8e83")}
                                    item={minField}
                                    items={numericMetricsList}
                                    onChange={(newValue) => {
                                        onUpdate(index, {
                                            minFieldId: newValue
                                                ? getItemId(newValue)
                                                : undefined,
                                        });
                                    }}
                                    hasGrouping
                                    flex={1}
                                />
                            )}
                            <SegmentedControl
                                value={minValueMode}
                                onChange={(value) => {
                                    if (value === GaugeValueMode.FIXED) {
                                        onUpdate(index, {
                                            minFieldId: undefined,
                                        });
                                    } else {
                                        if (numericMetricsList.length > 0) {
                                            onUpdate(index, {
                                                minFieldId: getItemId(
                                                    numericMetricsList[0],
                                                ),
                                            });
                                        }
                                    }
                                }}
                                data={[
                                    {
                                        label: (
                                            <Tooltip label={shuziBiTranslate("lightdash:ui_set_the_minimum_value_00325457")}>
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

                        <Group gap="xs" align="flex-end">
                            {maxValueMode === GaugeValueMode.FIXED ? (
                                <NumberInput
                                    size="xs"
                                    label={shuziBiTranslate("lightdash:native_filters_inputs_maxValue")}
                                    description={shuziBiTranslate("lightdash:ui_set_the_maximum_value_for_the_section_c4b9c12b")}
                                    value={section.max}
                                    onChange={(value) =>
                                        onUpdate(index, { max: Number(value) })
                                    }
                                    decimalScale={2}
                                    flex={1}
                                />
                            ) : (
                                <FieldSelect
                                    label={shuziBiTranslate("lightdash:native_filters_inputs_maxValue")}
                                    description={shuziBiTranslate("lightdash:ui_select_a_field_to_use_as_the_maximum_value_11b1f6f5")}
                                    item={maxField}
                                    items={numericMetricsList}
                                    onChange={(newValue) => {
                                        onUpdate(index, {
                                            maxFieldId: newValue
                                                ? getItemId(newValue)
                                                : undefined,
                                        });
                                    }}
                                    hasGrouping
                                    flex={1}
                                />
                            )}
                            <SegmentedControl
                                value={maxValueMode}
                                onChange={(value) => {
                                    if (value === GaugeValueMode.FIXED) {
                                        onUpdate(index, {
                                            maxFieldId: undefined,
                                        });
                                    } else {
                                        if (numericMetricsList.length > 0) {
                                            onUpdate(index, {
                                                maxFieldId: getItemId(
                                                    numericMetricsList[0],
                                                ),
                                            });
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
                    </Stack>
                </Accordion.Panel>
            </Accordion.Item>
        );
    },
);

export default GaugeSectionComponent;
