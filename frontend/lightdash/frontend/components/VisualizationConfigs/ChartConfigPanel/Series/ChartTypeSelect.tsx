// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { CartesianSeriesType } from '@lightdash/common';
import { type SelectProps, Select } from '@mantine/core';
import {
    IconChartArea,
    IconChartAreaLine,
    IconChartBar,
    IconChartDots,
    IconChartLine,
} from '@tabler/icons-react';
import { useMemo, type FC } from 'react';
import MantineIcon from '../../../common/MantineIcon';

const CHART_TYPE_OPTIONS = [
    { value: CartesianSeriesType.BAR, get label() { return shuziBiTranslate("lightdash:ui_bar_4eb2ca4a"); }, icon: IconChartBar },
    { value: CartesianSeriesType.LINE, get label() { return shuziBiTranslate("lightdash:ui_line_71261bc8"); }, icon: IconChartLine },
    { value: CartesianSeriesType.AREA, get label() { return shuziBiTranslate("lightdash:ui_area_77a69256"); }, icon: IconChartArea },
    {
        value: CartesianSeriesType.SCATTER,
        get label() { return shuziBiTranslate("lightdash:ui_scatter_b44777e8"); },
        icon: IconChartDots,
    },
];

type Props = {
    chartValue: string;
    showMixed: boolean;
    showLabel?: boolean;
} & Pick<SelectProps, 'onChange'>;

export const ChartTypeSelect: FC<Props> = ({
    chartValue,
    onChange,
    showMixed,
    showLabel = true,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const options = useMemo(
        () => [
            ...CHART_TYPE_OPTIONS,
            ...(showMixed
                ? [{ value: 'mixed', label: shuziBiTranslate("lightdash:ui_mixed_28d8d027"), icon: IconChartAreaLine }]
                : []),
        ],
        [showMixed, shuziBiLocale],
    );

    const selectedChartIcon = useMemo(
        () =>
            CHART_TYPE_OPTIONS.find((type) => type.value === chartValue)?.icon,
        [chartValue, shuziBiLocale],
    );

    return (
        <Select
            allowDeselect={false}
            label={showLabel && shuziBiTranslate("lightdash:ui_type_2cecf817")}
            value={chartValue}
            data={options}
            onChange={onChange}
            renderOption={({ option }) => {
                const chartType = options.find(
                    ({ value }) => value === option.value,
                );
                return chartType ? (
                    <MantineIcon icon={chartType.icon} />
                ) : (
                    option.label
                );
            }}
            leftSection={
                selectedChartIcon && (
                    <MantineIcon color="ldGray.8" icon={selectedChartIcon} />
                )
            }
            styles={{
                input: {
                    color: 'transparent',
                    width: '4px',
                },
            }}
        />
    );
};
