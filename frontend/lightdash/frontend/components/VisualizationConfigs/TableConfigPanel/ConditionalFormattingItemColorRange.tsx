// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    hasPercentageFormat,
    type ConditionalFormattingColorRange,
    type ConditionalFormattingConfigWithColorRange,
    type ConditionalFormattingMinMax,
    type FilterableItem,
} from '@lightdash/common';
import { Group, Stack, Select } from '@mantine/core';
import { IconPercentage } from '@tabler/icons-react';
import capitalize from 'lodash/capitalize';
import { startTransition, useCallback, type FC } from 'react';
import FilterNumberInput from '../../common/Filters/FilterInputs/FilterNumberInput';
import MantineIcon from '../../common/MantineIcon';
import ColorSelector from '../ColorSelector';
import { Config } from '../common/Config';

type Props = {
    config: ConditionalFormattingConfigWithColorRange;
    field: FilterableItem | undefined;
    colorPalette: string[];
    onChangeColorRange: (
        newColorRange: Partial<ConditionalFormattingColorRange>,
    ) => void;
    onChangeMinMax: (
        newMinMax: Partial<ConditionalFormattingMinMax<number | 'auto'>>,
    ) => void;
};

enum RangeValue {
    CUSTOM = 'custom',
    AUTO = 'auto',
}

const groups = [
    ['start', 'min'],
    ['end', 'max'],
] as const;

const ConditionalFormattingItemColorRange: FC<Props> = ({
    config,
    field,
    colorPalette,
    onChangeMinMax,
    onChangeColorRange,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const handleOnChangeColorRange = useCallback(
        (newColor: string, rangeName: string) => {
            startTransition(() => {
                onChangeColorRange({
                    [rangeName]: newColor,
                });
            });
        },
        [onChangeColorRange],
    );

    return (
        <Stack gap="xs">
            {groups.map(([rangeName, minMaxName]) => (
                <Group key={rangeName} gap="xs" wrap="nowrap" align="end">
                    <Select
                        allowDeselect={false}
                        style={{ flexBasis: '100%' }}
                        label={shuziBiTranslate("lightdash:template_46337a887fff", {v0: String(capitalize(minMaxName))})}
                        data={Object.values(RangeValue).map((value) => ({
                            value,
                            label:
                                value === RangeValue.AUTO
                                    ? `${capitalize(minMaxName)} value in table`
                                    : shuziBiTranslate("lightdash:ui_custom_f22813ad"),
                        }))}
                        value={
                            config.rule[minMaxName] === 'auto'
                                ? RangeValue.AUTO
                                : RangeValue.CUSTOM
                        }
                        onChange={(value) => {
                            if (value === RangeValue.AUTO) {
                                onChangeMinMax({ [minMaxName]: 'auto' });
                            } else {
                                onChangeMinMax({ [minMaxName]: 0 });
                            }
                        }}
                    />


                    <FilterNumberInput
                        flex="0 1 auto"
                        disabled={config.rule[minMaxName] === 'auto'}
                        placeholder={
                            config.rule[minMaxName] === 'auto'
                                ? shuziBiTranslate("lightdash:ui_auto_c6888ac4")
                                : undefined
                        }
                        label={
                            <Config.Label>
                                {capitalize(minMaxName)} <ShuziBiText i18nKey="lightdash:ui_value_1d775834" /> </Config.Label>
                        }
                        leftSection={
                            hasPercentageFormat(field) ? (
                                <MantineIcon icon={IconPercentage} />
                            ) : null
                        }
                        value={config.rule[minMaxName]}
                        onChange={(newValue) => {
                            if (newValue === null) return;

                            onChangeMinMax({
                                [minMaxName]: newValue,
                            });
                        }}
                    />

                    <ColorSelector
                        colorSwatchProps={{
                            style: {
                                flexShrink: '0',
                            },
                            size: '24px',
                            my: 3,
                        }}
                        color={config.color[rangeName]}
                        swatches={colorPalette}
                        onColorChange={(newColor) =>
                            handleOnChangeColorRange(newColor, rangeName)
                        }
                    />
                </Group>
            ))}
        </Stack>
    );
};

export default ConditionalFormattingItemColorRange;
