// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { memo, type FC } from 'react';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';
import { Display } from './MapDisplayConfig';
import { Layout } from './MapLayoutConfig';

export const ConfigTabs: FC = memo(() => { const shuziBiLocale = shuziBiUseLocale(); return (
    <VisualizationConfigTabs
        tabs={[
            { value: 'general', label: shuziBiTranslate("lightdash:ui_general_01940fd6"), panel: <Layout /> },
            { value: 'display', label: shuziBiTranslate("lightdash:ui_map_display_d0168614"), panel: <Display /> },
        ]}
    />
); });
