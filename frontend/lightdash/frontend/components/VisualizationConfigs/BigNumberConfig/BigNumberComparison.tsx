// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ComparisonFormatTypes,
    getItemId,
    type CompactOrAlias,
} from '@lightdash/common';
import { Group, SegmentedControl, Select, Stack, Switch } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { isBigNumberVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';
import { LabelEditor } from '../common/LabelEditor';
import classes from './BigNumberComparison.module.css';
import { StyleOptions } from './common';

type CompareTarget = 'previous_row' | 'another_field';

export const Comparison: React.FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap } = useVisualizationContext();

    const isBigNumber = isBigNumberVisualizationConfig(visualizationConfig);
    const chartConfig = isBigNumber
        ? visualizationConfig.chartConfig
        : undefined;

    const rememberedField = useRef(chartConfig?.comparisonField);

    const [compareTarget, setCompareTarget] = useState<CompareTarget>(
        chartConfig?.comparisonField !== undefined
            ? 'another_field'
            : 'previous_row',
    );

    useEffect(() => {
        setCompareTarget(
            chartConfig?.comparisonField !== undefined
                ? 'another_field'
                : 'previous_row',
        );
    }, [chartConfig?.comparisonField]);

    if (!isBigNumber || !chartConfig) return null;

    const {
        bigNumberComparisonStyle,
        setBigNumberComparisonStyle,
        showStyle,
        showComparison,
        setShowComparison,
        comparisonFormat,
        setComparisonFormat,
        flipColors,
        setFlipColors,
        comparisonLabel,
        setComparisonLabel,
        selectedField,
        getField,
        comparisonField,
        setComparisonField,
        granularityFields,
    } = chartConfig;

    const comparisonFieldItem = getField(comparisonField);

    const comparisonFieldItems = Object.values(itemsMap ?? {}).filter(
        (item) => getItemId(item) !== selectedField,
    );

    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Group gap="xs" align="center">
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_show_comparison_0ebe5ad4" /></Config.Heading>
                        <Switch
                            size="xs"
                            checked={showComparison}
                            onChange={() => {
                                setShowComparison(!showComparison);
                            }}
                        />
                    </Group>

                    {showComparison ? (
                        <>
                            <Group gap="xs">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_compare_to_500a115b" /></Config.Label>
                                <SegmentedControl
                                    data={[
                                        {
                                            value: 'previous_row' as CompareTarget,
                                            label: shuziBiTranslate("lightdash:ui_previous_row_d913033c"),
                                        },
                                        {
                                            value: 'another_field' as CompareTarget,
                                            label: shuziBiTranslate("lightdash:ui_same_row_adb10853"),
                                        },
                                    ]}
                                    value={compareTarget}
                                    onChange={(value) => {
                                        const target = value as CompareTarget;
                                        setCompareTarget(target);
                                        if (target === 'previous_row') {
                                            rememberedField.current =
                                                comparisonField;
                                            setComparisonField(undefined);
                                        } else {
                                            setComparisonField(
                                                rememberedField.current,
                                            );
                                        }
                                    }}
                                />
                            </Group>

                            {compareTarget === 'another_field' && (
                                <FieldSelect
                                    label={shuziBiTranslate("lightdash:ui_field_9a346a5c")}
                                    item={comparisonFieldItem}
                                    items={comparisonFieldItems}
                                    onChange={(newValue) => {
                                        const fieldId = newValue
                                            ? getItemId(newValue)
                                            : undefined;
                                        rememberedField.current = fieldId;
                                        setComparisonField(fieldId);
                                    }}
                                    hasGrouping
                                />
                            )}

                            <Group gap="xs">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_format_d91677e9" /></Config.Label>
                                <SegmentedControl
                                    data={[
                                        {
                                            value: ComparisonFormatTypes.RAW,
                                            label: shuziBiTranslate("lightdash:ui_raw_value_53da99c1"),
                                        },
                                        {
                                            value: ComparisonFormatTypes.PERCENTAGE,
                                            label: shuziBiTranslate("lightdash:ui_percentage_dc5643ee"),
                                        },
                                    ]}
                                    value={
                                        comparisonFormat ===
                                        ComparisonFormatTypes.PERCENTAGE
                                            ? ComparisonFormatTypes.PERCENTAGE
                                            : ComparisonFormatTypes.RAW
                                    }
                                    onChange={(e) => {
                                        setComparisonFormat(
                                            e as ComparisonFormatTypes,
                                        );
                                    }}
                                />
                            </Group>

                            <Switch
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_flip_positive_color_14b4d547")}
                                checked={flipColors}
                                onChange={() => {
                                    setFlipColors(!flipColors);
                                }}
                                labelPosition="left"
                                classNames={{
                                    label: classes.switchLabel,
                                }}
                            />

                            {showStyle &&
                                comparisonFormat ===
                                    ComparisonFormatTypes.RAW && (
                                    <Select
                                        label={shuziBiTranslate("lightdash:ui_style_f27c976e")}
                                        data={StyleOptions.map(option => ({ ...option }))}
                                        value={bigNumberComparisonStyle ?? ''}
                                        onChange={(newValue) => {
                                            if (!newValue) {
                                                setBigNumberComparisonStyle(
                                                    undefined,
                                                );
                                            } else {
                                                setBigNumberComparisonStyle(
                                                    newValue as CompactOrAlias,
                                                );
                                            }
                                        }}
                                    />
                                )}

                            <LabelEditor
                                label={shuziBiTranslate("lightdash:ui_comparison_label_90663046")}
                                value={comparisonLabel ?? ''}
                                placeholder={shuziBiTranslate("lightdash:ui_add_an_optional_label_b66a9260")}
                                onChange={setComparisonLabel}
                                fields={granularityFields}
                            />
                        </>
                    ) : null}
                </Config.Section>
            </Config>
        </Stack>
    );
};
