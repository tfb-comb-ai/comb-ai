// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { memo, type FC } from 'react';
import { VisualizationConfigTabs } from '../common/VisualizationConfigTabs';
import { Comparison } from './BigNumberComparison';
import { BigNumberConditionalFormatting } from './BigNumberConditionalFormatting';
import { Layout } from './BigNumberLayout';

export const ConfigTabs: FC = memo(() => { const shuziBiLocale = shuziBiUseLocale(); return (
    <VisualizationConfigTabs
        tabs={[
            { value: 'layout', label: shuziBiTranslate("lightdash:ui_layout_3d966ed4"), panel: <Layout /> },
            { value: 'comparison', label: shuziBiTranslate("lightdash:ui_comparison_aa17c506"), panel: <Comparison /> },
            {
                value: 'conditionalFormatting',
                label: shuziBiTranslate("lightdash:ui_conditional_formatting_1a1ad102"),
                panel: <BigNumberConditionalFormatting />,
            },
        ]}
    />
); });
