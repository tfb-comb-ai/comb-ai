// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { memo, type FC } from 'react';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';
import { Display } from './TreemapDisplayConfig';
import { Layout } from './TreemapLayoutConfig';

export const ConfigTabs: FC = memo(() => { const shuziBiLocale = shuziBiUseLocale(); return (
    <VisualizationConfigTabs
        tabs={[
            { value: 'layout', label: shuziBiTranslate("lightdash:ui_layout_3d966ed4"), panel: <Layout /> },
            { value: 'display', label: shuziBiTranslate("lightdash:ui_display_c36c4b3f"), panel: <Display /> },
        ]}
    />
); });
