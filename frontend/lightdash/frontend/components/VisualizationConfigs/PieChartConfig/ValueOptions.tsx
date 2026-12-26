// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";


import {
    PieChartValueLabels,
    type PieChartValueLabel,
} from '@lightdash/common';
import { Checkbox, Group, SegmentedControl } from '@mantine/core';
import { type FC } from 'react';
import ColorSelector from '../ColorSelector';
import { Config } from '../common/Config';

type ValueOptionsProps = {
    isValueLabelOverriden?: boolean;
    isShowValueOverriden?: boolean;
    isShowPercentageOverriden?: boolean;

    valueLabel: PieChartValueLabel;
    showValue: boolean;
    showPercentage: boolean;
    valueLabelColor?: string;
    defaultValueLabelColor?: string;
    swatches?: string[];

    onValueLabelChange: (newValueLabel: PieChartValueLabel) => void;
    onToggleShowValue: (newValue: boolean) => void;
    onToggleShowPercentage: (newValue: boolean) => void;
    onValueLabelColorChange?: (color: string | undefined) => void;
};

export const ValueOptions: FC<ValueOptionsProps> = ({
    isValueLabelOverriden = false,
    isShowValueOverriden = false,
    isShowPercentageOverriden = false,

    valueLabel,
    showValue,
    showPercentage,
    valueLabelColor,
    defaultValueLabelColor,
    swatches = [],

    onValueLabelChange,
    onToggleShowValue,
    onToggleShowPercentage,
    onValueLabelColorChange,
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <>
        <Group gap="xs" wrap="nowrap">
            <Config.Label><ShuziBiText i18nKey="lightdash:ui_value_position_e90b5304" /></Config.Label>
            <SegmentedControl
                value={isValueLabelOverriden ? 'mixed' : valueLabel}
                data={[
                    ...(isValueLabelOverriden ? [['mixed', 'Mixed']] : []),
                    ...Object.entries(PieChartValueLabels),
                ].map(([value, label]) => ({
                    value,
                    label,
                    disabled: value === 'mixed',
                }))}
                onChange={(value: string) => {
                    onValueLabelChange(value as PieChartValueLabel);
                }}
            />
        </Group>

        {valueLabel !== 'hidden' && (
            <>
                <Group gap="xs">
                    <Checkbox
                        size="xs"
                        indeterminate={isShowValueOverriden}
                        checked={showValue}
                        onChange={(newValue) =>
                            onToggleShowValue(newValue.currentTarget.checked)
                        }
                        label={shuziBiTranslate("lightdash:ui_show_value_aaef802c")}
                    />

                    <Checkbox
                        size="xs"
                        indeterminate={isShowPercentageOverriden}
                        checked={showPercentage}
                        onChange={(newValue) =>
                            onToggleShowPercentage(
                                newValue.currentTarget.checked,
                            )
                        }
                        label={shuziBiTranslate("lightdash:ui_show_percentage_78ffdc3c")}
                    />
                </Group>

                {onValueLabelColorChange && (
                    <Group gap="xs" wrap="nowrap">
                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_label_color_88a0ce24" /></Config.Label>
                        <ColorSelector
                            color={valueLabelColor}
                            defaultColor={defaultValueLabelColor}
                            swatches={swatches}
                            withAlpha
                            ariaLabel="Select value label color"
                            onColorChange={onValueLabelColorChange}
                            onColorReset={
                                valueLabelColor
                                    ? () => onValueLabelColorChange(undefined)
                                    : undefined
                            }
                            resetLabel="Use automatic color"
                        />
                    </Group>
                )}
            </>
        )}
    </>
); };
