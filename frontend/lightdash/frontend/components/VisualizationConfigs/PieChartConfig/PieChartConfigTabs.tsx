// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { memo, type FC } from 'react';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';
import { Display } from './PieChartDisplayConfig';
import { Layout } from './PieChartLayoutConfig';
import { Series } from './PieChartSeriesConfig';

export const ConfigTabs: FC = memo(() => { const shuziBiLocale = shuziBiUseLocale(); return (
    <VisualizationConfigTabs
        tabs={[
            { value: 'layout', label: shuziBiTranslate("lightdash:ui_layout_3d966ed4"), panel: <Layout /> },
            { value: 'series', label: shuziBiTranslate("lightdash:ui_series_3dbc041b"), panel: <Series /> },
            { value: 'display', label: shuziBiTranslate("lightdash:ui_display_c36c4b3f"), panel: <Display /> },
        ]}
    />
); });
