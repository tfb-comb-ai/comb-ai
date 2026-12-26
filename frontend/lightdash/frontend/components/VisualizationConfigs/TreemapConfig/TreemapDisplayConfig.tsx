// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Group, Stack, Tooltip } from '@mantine/core';
import { IconHelpCircle } from '@tabler/icons-react';
import React from 'react';
import MantineIcon from '../../common/MantineIcon';
import { NumberInput } from '../../common/NumberInput';
import { isTreemapVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';

export const Display: React.FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();

    if (!isTreemapVisualizationConfig(visualizationConfig)) return null;

    const { visibleMin, setVisibleMin, leafDepth, setLeafDepth } =
        visualizationConfig.chartConfig;

    return (
        <Stack>
            <Config>
                <Stack gap="xs">
                    <Group gap="xs">
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_minimum_section_size_2aa655b3" /></Config.Heading>
                        <Tooltip
                            maw={350}
                            label={shuziBiTranslate("lightdash:ui_any_sections_smaller_than_this_will_not_be_displayed_you_can_zoom_in_to_see_smaller_sections_614b5a45")}
                        >
                            <MantineIcon
                                icon={IconHelpCircle}
                                size="md"
                                display="inline"
                                color="gray"
                            />
                        </Tooltip>
                        <NumberInput
                            size="xs"
                            value={visibleMin}
                            onChange={(value) => {
                                if (typeof value === 'number')
                                    setVisibleMin(value);
                            }}
                            min={0}
                            step={500}
                            suffix="px²"
                        />
                    </Group>
                    <Group gap="xs">
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_max_leaf_depth_426292c6" /></Config.Heading>
                        <Tooltip
                            maw={350}
                            label={shuziBiTranslate("lightdash:ui_the_maximum_depth_of_the_treemap_if_set_deeper_levels_can_be_viewed_by_clicking_on_nodes_76f81f73")}
                        >
                            <MantineIcon
                                icon={IconHelpCircle}
                                size="md"
                                display="inline"
                                color="gray"
                            />
                        </Tooltip>
                        <NumberInput
                            size="xs"
                            value={leafDepth}
                            onChange={(value) => {
                                if (typeof value === 'number')
                                    setLeafDepth(value);
                            }}
                            min={1}
                            placeholder={shuziBiTranslate("lightdash:ui_no_limit_9ad329f1")}
                        />
                    </Group>
                </Stack>
            </Config>
        </Stack>
    );
};
