// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { getItemId } from '@lightdash/common';
import { memo, type FC } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { isGaugeVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';

export const GaugeFieldsConfig: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();

    if (!isGaugeVisualizationConfig(visualizationConfig)) {
        return null;
    }

    const {
        chartConfig: {
            selectedField: selectedFieldId,
            setSelectedField,
            getField,
        },
        numericMetrics,
    } = visualizationConfig;

    const selectedField = getField(selectedFieldId);

    return (
        <Config>
            <Config.Section>
                <Config.Heading><ShuziBiText i18nKey="lightdash:ui_field_9a346a5c" /></Config.Heading>
                <FieldSelect
                    label={shuziBiTranslate("lightdash:ui_selected_field_7fc0b9cf")}
                    description={shuziBiTranslate("lightdash:ui_select_a_metric_to_display_on_the_gauge_64d0e928")}
                    item={selectedField}
                    items={Object.values(numericMetrics ?? {})}
                    onChange={(newValue) => {
                        setSelectedField(
                            newValue ? getItemId(newValue) : undefined,
                        );
                    }}
                    hasGrouping
                />
            </Config.Section>
        </Config>
    );
});
