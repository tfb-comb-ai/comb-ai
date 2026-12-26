// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { memo, useMemo, type FC } from 'react';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import { VisualizationConfigTabs } from '../../common/VisualizationConfigTabs';
import { Axes } from '../Axes';
import { Grid } from '../Grid';
import { Layout } from '../Layout';
import { Legend } from '../Legend';
import { Series } from '../Series';

export const ConfigTabs: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { itemsMap } = useVisualizationContext();

    const items = useMemo(() => Object.values(itemsMap || {}), [itemsMap]);

    return (
        <VisualizationConfigTabs
            tabs={[
                {
                    value: 'layout',
                    label: shuziBiTranslate("lightdash:ui_layout_3d966ed4"),
                    panel: <Layout items={items} />,
                },
                {
                    value: 'series',
                    label: shuziBiTranslate("lightdash:ui_series_3dbc041b"),
                    panel: <Series items={items} />,
                },
                {
                    value: 'axes',
                    label: shuziBiTranslate("lightdash:ui_axes_898866c8"),
                    panel: <Axes itemsMap={itemsMap} />,
                },
                {
                    value: 'legend',
                    label: shuziBiTranslate("lightdash:ui_display_c36c4b3f"),
                    panel: <Legend items={items} />,
                },
                { value: 'grid', label: shuziBiTranslate("lightdash:ui_margins_2b8ffd2d"), panel: <Grid /> },
            ]}
        />
    );
});
