// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    sortedItemsForXAxis,
    sortedItemsForYAxis,
    type ItemsMap,
} from '@lightdash/common';
import { Menu, Button } from '@mantine/core';
import {
    IconChartBar,
    IconChartBubble,
    IconFilter,
    IconFlame,
    IconPlus,
    IconStairs,
    IconWorld,
} from '@tabler/icons-react';
import { useCallback } from 'react';
import MantineIcon from '../../../../common/MantineIcon';
import { generateVegaTemplate } from '../utils/templates';
import { TemplateType } from '../utils/vegaTemplates';

const getTemplateIcon = (template: TemplateType) => {
    switch (template) {
        case TemplateType.BAR_CHART:
            return IconChartBar;
        case TemplateType.HEATMAP:
            return IconFlame;
        case TemplateType.BUBBLE_PLOTS:
            return IconChartBubble;
        case TemplateType.FUNNEL_CHART:
            return IconFilter;
        case TemplateType.WATERFALL_CHART:
            return IconStairs;
        case TemplateType.MAP:
            return IconWorld;
    }

    return IconChartBar;
};
export const SelectTemplate = ({
    itemsMap,
    isCustomConfig,
    setEditorConfig,
}: {
    itemsMap: ItemsMap | undefined;
    isCustomConfig: boolean;
    isEditorEmpty: boolean;
    setEditorConfig: (config: string) => void;
}) => {
    const loadTemplate = useCallback(
        (template: TemplateType) => {
            if (!isCustomConfig) return null;

            const xField = sortedItemsForXAxis(itemsMap)[0];
            const [yField, extraField] = sortedItemsForYAxis(itemsMap);

            const templateString = generateVegaTemplate(
                template,
                xField,
                yField,
                extraField,
            );
            setEditorConfig(templateString);
        },
        [isCustomConfig, itemsMap, setEditorConfig],
    );

    return (
        <Menu
            position="bottom"
            withArrow
            closeOnClickOutside
            closeOnEscape
            offset={2}
            width={183}
            closeOnItemClick
        >
            <Menu.Dropdown>
                {Object.values(TemplateType).map((template) => (
                    <Menu.Item
                        key={template}
                        onClick={() => loadTemplate(template)}
                        leftSection={
                            <MantineIcon icon={getTemplateIcon(template)} />
                        }
                    >
                        {template}
                    </Menu.Item>
                ))}
                <Menu.Divider />
                <Menu.Label> <ShuziBiText i18nKey="lightdash:ui_selecting_a_new_template_will_reset_the_config_use_ctrl_z_to_undo_69bcbf87" /> </Menu.Label>
            </Menu.Dropdown>
            <Menu.Target>
                <Button
                    variant="default"
                    size="compact-sm"
                    fz="xs"
                    leftSection={<MantineIcon icon={IconPlus} />}
                > <ShuziBiText i18nKey="lightdash:ui_insert_template_b28c3297" /> </Button>
            </Menu.Target>
        </Menu>
    );
};
