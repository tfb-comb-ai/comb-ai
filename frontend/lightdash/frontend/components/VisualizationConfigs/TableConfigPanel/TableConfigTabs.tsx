// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { memo, type FC } from 'react';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';
import { ColumnCellDisplay } from './ColumnCellDisplay';
import ConditionalFormattingList from './ConditionalFormattingList';
import GeneralSettings from './GeneralSettings';

export const ConfigTabs: FC = memo(() => { const shuziBiLocale = shuziBiUseLocale(); return (
    <VisualizationConfigTabs
        tabs={[
            { value: 'general', label: shuziBiTranslate("lightdash:ui_general_01940fd6"), panel: <GeneralSettings /> },
            {
                value: 'conditional-formatting',
                label: shuziBiTranslate("lightdash:ui_conditional_formatting_1a1ad102"),
                panel: <ConditionalFormattingList />,
            },
            {
                value: 'cell-display',
                label: shuziBiTranslate("lightdash:ui_cell_display_04ecc0d0"),
                panel: <ColumnCellDisplay />,
            },
        ]}
    />
); });
