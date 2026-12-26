// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { memo, type FC } from 'react';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';
import { GaugeDisplayConfig } from './GaugeDisplayConfig';
import { GaugeFieldsConfig } from './GaugeFieldsConfig';

export const ConfigTabs: FC = memo(() => { const shuziBiLocale = shuziBiUseLocale(); return (
    <VisualizationConfigTabs
        tabs={[
            { value: 'fields', label: shuziBiTranslate("lightdash:ui_layout_3d966ed4"), panel: <GaugeFieldsConfig /> },
            {
                value: 'display',
                label: shuziBiTranslate("lightdash:ui_display_c36c4b3f"),
                panel: <GaugeDisplayConfig />,
            },
        ]}
    />
); });
