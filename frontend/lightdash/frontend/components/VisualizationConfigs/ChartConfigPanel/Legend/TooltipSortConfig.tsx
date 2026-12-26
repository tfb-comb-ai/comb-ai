// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { TooltipSortByOptions, type TooltipSortBy } from '@lightdash/common';
import { Group, Select } from '@mantine/core';
import { type FC } from 'react';
import { isCartesianVisualizationConfig } from '../../../LightdashVisualization/types';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import { Config } from '../../common/Config';

const TOOLTIP_SORT_OPTIONS = [
    { value: TooltipSortByOptions.DEFAULT, get label() { return shuziBiTranslate("lightdash:native_filters_summary_default"); } },
    { value: TooltipSortByOptions.ALPHABETICAL, get label() { return shuziBiTranslate("lightdash:ui_alphabetical_fb710041"); } },
    {
        value: TooltipSortByOptions.VALUE_DESCENDING,
        get label() { return shuziBiTranslate("lightdash:ui_value_descending_acad6bae"); },
    },
    { value: TooltipSortByOptions.VALUE_ASCENDING, get label() { return shuziBiTranslate("lightdash:ui_value_ascending_af949b6e"); } },
];

export const TooltipSortConfig: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();

    if (!isCartesianVisualizationConfig(visualizationConfig)) return null;

    const { tooltipSort, setTooltipSort } = visualizationConfig.chartConfig;

    const handleChange = (value: string | null) => {
        if (value === null || value === TooltipSortByOptions.DEFAULT) {
            setTooltipSort(undefined);
        } else {
            setTooltipSort(value as TooltipSortBy);
        }
    };

    return (
        <Group gap="xs">
            <Config.Label><ShuziBiText i18nKey="lightdash:ui_sort_by_57e393e2" /></Config.Label>
            <Select
                data={TOOLTIP_SORT_OPTIONS}
                value={tooltipSort ?? TooltipSortByOptions.DEFAULT}
                onChange={handleChange}
                w={160}
                size="xs"
            />
        </Group>
    );
};
